using System.Runtime.InteropServices;
using Sdcb.FFmpeg.Raw;

namespace RemoteLink.Api.Screens;

/// <summary>Low-latency H.264 encoder: hardware when present, libx264 otherwise. Output is Annex-B.</summary>
public sealed unsafe class H264Encoder : IDisposable
{
    private static readonly string[] Candidates = ["h264_nvenc", "h264_amf", "h264_qsv", "libx264"];

    private AVCodecContext* _ctx;
    private AVFrame*        _frame;
    private AVPacket*       _pkt;
    private SwsContext*     _sws;
    private (int SrcW, int SrcH, int DstW, int DstH, int Fps, int BitRate) _config;
    private long            _pts;

    // Hardware encoders may keep SPS/PPS here instead of repeating them in every keyframe.
    private byte[]? _parameterSets;

    public bool    IsAvailable { get; }
    public string? CodecName   { get; private set; }

    /// <summary>False after (re)opening, until <see cref="Load"/> is called.</summary>
    public bool    HasPicture  { get; private set; }

    public H264Encoder()
    {
        try
        {
            _ = ffmpeg.avcodec_version(); // throws DllNotFoundException when the native DLLs are missing
            IsAvailable = true;
        }
        catch (Exception ex) when (ex is DllNotFoundException or TypeInitializationException or EntryPointNotFoundException)
        {
            IsAvailable = false;
        }
    }

    /// <summary>(Re)opens the encoder if any setting changed. Returns false when no encoder can be opened.</summary>
    public bool Configure(int srcW, int srcH, int dstW, int dstH, int fps, int bitRate)
    {
        if (!IsAvailable) return false;
        var config = (srcW, srcH, dstW, dstH, fps, bitRate);
        if (_ctx != null && _config == config) return true;

        Close();
        foreach (var name in Candidates)
        {
            _ctx = TryOpen(name, dstW, dstH, fps, bitRate);
            if (_ctx == null) continue;
            CodecName = name;
            break;
        }
        if (_ctx == null) return false;

        if (_ctx->extradata != null && _ctx->extradata_size > 0)
        {
            _parameterSets = new byte[_ctx->extradata_size];
            Marshal.Copy((IntPtr)_ctx->extradata, _parameterSets, 0, _parameterSets.Length);
        }

        _frame         = ffmpeg.av_frame_alloc();
        _frame->width  = dstW;
        _frame->height = dstH;
        _frame->format = (int)AVPixelFormat.Yuv420p;
        ffmpeg.av_frame_get_buffer(_frame, 0);
        _pkt = ffmpeg.av_packet_alloc();

        // Scaling and colour conversion happen in one pass.
        _sws = ffmpeg.sws_getContext(srcW, srcH, AVPixelFormat.Bgr0, dstW, dstH, AVPixelFormat.Yuv420p,
            (int)SWS.Bilinear, null, null, null);
        var bt709 = ffmpeg.sws_getCoefficients((int)AVColorSpace.Bt709);
        ffmpeg.sws_setColorspaceDetails(_sws, bt709, 1, bt709, 0, 0, 1 << 16, 1 << 16);

        _config = config;
        _pts    = 0;
        return true;
    }

    private static AVCodecContext* TryOpen(string name, int width, int height, int fps, int bitRate)
    {
        var codec = ffmpeg.avcodec_find_encoder_by_name(name);
        if (codec == null) return null;
        var ctx = ffmpeg.avcodec_alloc_context3(codec);
        if (ctx == null) return null;

        ctx->width          = width;
        ctx->height         = height;
        ctx->pix_fmt        = AVPixelFormat.Yuv420p;
        ctx->time_base      = new AVRational { Num = 1, Den = fps };
        ctx->framerate      = new AVRational { Num = fps, Den = 1 };
        ctx->bit_rate       = bitRate;
        ctx->rc_max_rate    = bitRate;
        ctx->rc_buffer_size = bitRate / 4;  // a quarter second, so scene changes can't build a backlog
        ctx->gop_size       = fps * 4;      // clients that need one sooner ask for it
        ctx->max_b_frames   = 0;
        ctx->colorspace      = AVColorSpace.Bt709; // browsers guess when this is missing, and tints go wrong
        ctx->color_primaries = AVColorPrimaries.Bt709;
        ctx->color_trc       = AVColorTransferCharacteristic.Bt709;
        ctx->color_range     = AVColorRange.Mpeg;

        switch (name)
        {
            case "h264_nvenc":
                SetOption(ctx, "preset", "p4");
                SetOption(ctx, "tune", "ull");
                SetOption(ctx, "delay", "0");
                SetOption(ctx, "zerolatency", "1");
                SetOption(ctx, "forced-idr", "1"); // a requested keyframe must be a real entry point
                break;
            case "h264_amf":
                SetOption(ctx, "usage", "ultralowlatency");
                SetOption(ctx, "quality", "speed");
                SetOption(ctx, "forced_idr", "1");
                break;
            case "h264_qsv":
                SetOption(ctx, "preset", "veryfast");
                SetOption(ctx, "async_depth", "1");
                SetOption(ctx, "forced_idr", "1");
                break;
            case "libx264":
                SetOption(ctx, "preset", "ultrafast");
                SetOption(ctx, "tune", "zerolatency");
                SetOption(ctx, "forced-idr", "1");
                break;
        }

        if (ffmpeg.avcodec_open2(ctx, codec, null) >= 0) return ctx;
        ffmpeg.avcodec_free_context(&ctx);
        return null;
    }

    // Encoders ignore options they don't know, so a failure here only costs latency.
    private static void SetOption(AVCodecContext* ctx, string key, string value) =>
        ffmpeg.av_opt_set(ctx->priv_data, key, value, 0);

    /// <summary>Loads a new picture. Skip this for unchanged frames; <see cref="Encode"/> reuses the last one.</summary>
    public void Load(DibBuffer source)
    {
        ffmpeg.av_frame_make_writable(_frame); // the encoder may still hold a reference to the previous picture
        var src        = new byte*[] { source.Bits, null, null, null };
        var srcStrides = new[] { source.Stride, 0, 0, 0 };
        var dst        = new byte*[] { (byte*)_frame->data[0], (byte*)_frame->data[1], (byte*)_frame->data[2], null };
        var dstStrides = new[] { _frame->linesize[0], _frame->linesize[1], _frame->linesize[2], 0 };
        ffmpeg.sws_scale(_sws, src, srcStrides, 0, source.Height, dst, dstStrides);
        HasPicture = true;
    }

    public H264Frame? Encode(bool keyFrame)
    {
        _frame->pict_type = keyFrame ? AVPictureType.I : AVPictureType.None;
        _frame->pts       = _pts++;
        if (ffmpeg.avcodec_send_frame(_ctx, _frame) < 0) return null;
        if (ffmpeg.avcodec_receive_packet(_ctx, _pkt) < 0) return null;

        bool isKey = (_pkt->flags & ffmpeg.AV_PKT_FLAG_KEY) != 0;
        var  data  = new ReadOnlySpan<byte>((void*)_pkt->data, _pkt->size);
        var  bytes = isKey && _parameterSets is not null && !ContainsSps(data)
            ? [.. _parameterSets, .. data]
            : data.ToArray();
        ffmpeg.av_packet_unref(_pkt);
        return new H264Frame(isKey ? LowDelaySps.Patch(bytes) : bytes, isKey);
    }

    private static bool ContainsSps(ReadOnlySpan<byte> data)
    {
        // Parameter sets always come first, so there is no need to scan the whole picture.
        var head = data[..Math.Min(data.Length, 256)];
        for (int i = 0; i + 3 < head.Length; i++)
            if (head[i] == 0 && head[i + 1] == 0 && head[i + 2] == 1 && (head[i + 3] & 0x1F) == 7)
                return true;
        return false;
    }

    public void Dispose() => Close();

    public void Close()
    {
        if (_sws   != null) { ffmpeg.sws_freeContext(_sws); _sws = null; }
        if (_frame != null) { var f = _frame; ffmpeg.av_frame_free(&f);       _frame = null; }
        if (_pkt   != null) { var p = _pkt;   ffmpeg.av_packet_free(&p);      _pkt   = null; }
        if (_ctx   != null) { var c = _ctx;   ffmpeg.avcodec_free_context(&c); _ctx  = null; }
        _parameterSets = null;
        CodecName      = null;
        HasPicture     = false;
    }
}

public sealed record H264Frame(byte[] Data, bool IsKeyFrame);
