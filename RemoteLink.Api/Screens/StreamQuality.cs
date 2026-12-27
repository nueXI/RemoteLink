namespace RemoteLink.Api.Screens;

/// <param name="MaxLongSide">Longest side of the encoded picture; larger screens are scaled down to it.</param>
public sealed record StreamQuality(string Name, int MaxLongSide, int Fps, int BitRate, long JpegQuality)
{
    public static readonly StreamQuality Smooth   = new("smooth",   1280, 60,  6_000_000, 55);
    public static readonly StreamQuality Balanced = new("balanced", 1920, 30,  8_000_000, 65);
    public static readonly StreamQuality Sharp    = new("sharp",    2560, 30, 16_000_000, 82);

    public static StreamQuality? Find(string? name) => name switch
    {
        "smooth"   => Smooth,
        "balanced" => Balanced,
        "sharp"    => Sharp,
        _          => null
    };

    /// <summary>Output size for a source, preserving aspect ratio. Both sides are even, as 4:2:0 video requires.</summary>
    public (int Width, int Height) Fit(int width, int height)
    {
        double scale = Math.Min(1.0, (double)MaxLongSide / Math.Max(width, height));
        return ((int)(width * scale) & ~1, (int)(height * scale) & ~1);
    }
}
