namespace RemoteLink.Api.Screens;

/// <summary>
/// Rewrites an H.264 sequence header (SPS) to promise that frames are never reordered. Hardware encoders
/// leave that unsaid, and decoders then hold back several frames just in case — over 100 ms at 30 fps.
/// </summary>
public static class LowDelaySps
{
    private static readonly int[] HighProfiles = [100, 110, 122, 244, 44, 83, 86, 118, 128];

    /// <summary>Patches the first SPS in an Annex-B packet. Returns the packet unchanged if there is nothing to do.</summary>
    public static byte[] Patch(byte[] packet)
    {
        int limit = Math.Min(packet.Length - 4, 256); // parameter sets come first
        for (int i = 0; i < limit; i++)
        {
            if (packet[i] != 0 || packet[i + 1] != 0 || packet[i + 2] != 1 || (packet[i + 3] & 0x1F) != 7) continue;
            int start = i + 3, end = start + 1;
            while (end + 2 < packet.Length && !(packet[end] == 0 && packet[end + 1] == 0 && packet[end + 2] <= 1)) end++;
            if (end + 2 >= packet.Length) end = packet.Length;
            return Rewrite(packet.AsSpan(start, end - start)) is { } sps
                ? [.. packet.AsSpan(0, start), .. sps, .. packet.AsSpan(end)]
                : packet;
        }
        return packet;
    }

    /// <summary>Returns null for headers that already say so, or that use features not handled here.</summary>
    private static byte[]? Rewrite(ReadOnlySpan<byte> nal)
    {
        var r = new BitReader(RemoveEmulationPrevention(nal));
        r.Skip(8);
        int profile = (int)r.Bits(8);
        r.Skip(16);
        r.Ue();
        if (HighProfiles.Contains(profile))
        {
            if (r.Ue() == 3) r.Skip(1);
            r.Ue(); r.Ue(); r.Skip(1);
            if (r.Bits(1) == 1) return null; // custom scaling lists
        }
        r.Ue();
        uint orderType = r.Ue();
        if (orderType == 0) r.Ue();
        else if (orderType == 1)
        {
            r.Skip(1); r.Ue(); r.Ue();
            for (uint n = r.Ue(); n > 0; n--) r.Ue();
        }
        uint refFrames = r.Ue();
        r.Skip(1); r.Ue(); r.Ue();
        if (r.Bits(1) == 0) r.Skip(1);
        r.Skip(1);
        if (r.Bits(1) == 1) { r.Ue(); r.Ue(); r.Ue(); r.Ue(); }

        int beforeVui = r.Position;
        bool hasVui = r.Bits(1) == 1;
        if (hasVui)
        {
            if (r.Bits(1) == 1 && r.Bits(8) == 255) r.Skip(32);  // aspect ratio
            if (r.Bits(1) == 1) r.Skip(1);                       // overscan
            if (r.Bits(1) == 1) { r.Skip(4); if (r.Bits(1) == 1) r.Skip(24); } // colour
            if (r.Bits(1) == 1) { r.Ue(); r.Ue(); }              // chroma location
            if (r.Bits(1) == 1) r.Skip(65);                      // timing
            bool nalHrd = r.Bits(1) == 1; if (nalHrd) SkipHrd(r);
            bool vclHrd = r.Bits(1) == 1; if (vclHrd) SkipHrd(r);
            if (nalHrd || vclHrd) r.Skip(1);
            r.Skip(1);
        }
        int beforeRestriction = r.Position;
        if (hasVui && r.Bits(1) == 1) return null; // the encoder already made its own promise

        var w = new BitWriter();
        w.Copy(r, hasVui ? beforeRestriction : beforeVui);
        if (!hasVui) w.Bits(0b1_0000_0000, 9);     // VUI present, and none of its optional parts before this one
        w.Bits(0b11, 2);                           // restrictions follow; motion vectors may cross the edges
        w.Ue(2); w.Ue(1); w.Ue(16); w.Ue(16);      // the standard's own defaults
        w.Ue(0);                                   // frames that may be reordered
        w.Ue(refFrames);                           // frames that must be kept
        w.Bits(1, 1);                              // stop bit
        return AddEmulationPrevention(w.ToArray());
    }

    private static void SkipHrd(BitReader r)
    {
        uint count = r.Ue() + 1;
        r.Skip(8);
        for (; count > 0; count--) { r.Ue(); r.Ue(); r.Skip(1); }
        r.Skip(20);
    }

    private static byte[] RemoveEmulationPrevention(ReadOnlySpan<byte> data)
    {
        var output = new List<byte>(data.Length);
        int zeros = 0;
        foreach (byte b in data)
        {
            if (zeros >= 2 && b == 3) { zeros = 0; continue; }
            zeros = b == 0 ? zeros + 1 : 0;
            output.Add(b);
        }
        return [.. output];
    }

    private static byte[] AddEmulationPrevention(byte[] data)
    {
        var output = new List<byte>(data.Length + 4);
        int zeros = 0;
        foreach (byte b in data)
        {
            if (zeros >= 2 && b <= 3) { output.Add(3); zeros = 0; }
            zeros = b == 0 ? zeros + 1 : 0;
            output.Add(b);
        }
        return [.. output];
    }

    private sealed class BitReader(byte[] data)
    {
        public int Position { get; private set; }

        public uint Bits(int count)
        {
            uint value = 0;
            for (; count > 0; count--, Position++) value = value << 1 | Bit(Position);
            return value;
        }

        public uint Bit(int position) => position / 8 < data.Length ? (uint)(data[position / 8] >> (7 - position % 8)) & 1 : 0;
        public void Skip(int count) => Position += count;

        /// <summary>Exp-Golomb number. Signed ones have the same length, so this skips those too.</summary>
        public uint Ue()
        {
            int zeros = 0;
            while (Bits(1) == 0 && zeros < 32) zeros++;
            return (uint)((1UL << zeros) - 1 + Bits(zeros));
        }
    }

    private sealed class BitWriter
    {
        private readonly List<byte> _bytes = [];
        private int _position;

        public void Bits(uint value, int count)
        {
            for (int i = count - 1; i >= 0; i--, _position++)
            {
                if (_position % 8 == 0) _bytes.Add(0);
                _bytes[^1] |= (byte)((value >> i & 1) << (7 - _position % 8));
            }
        }

        public void Ue(uint value)
        {
            int length = 32 - System.Numerics.BitOperations.LeadingZeroCount(value + 1);
            Bits(0, length - 1);
            Bits(value + 1, length);
        }

        public void Copy(BitReader source, int count)
        {
            for (int i = 0; i < count; i++) Bits(source.Bit(i), 1);
        }

        public byte[] ToArray() => [.. _bytes];
    }
}
