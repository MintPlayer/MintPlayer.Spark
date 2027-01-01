using MintPlayer.AI.ReinforcementLearning.Core.Nn;

namespace MintPlayer.MusicSplitter.Training;

/// <summary>
/// Where the two layers between all tones and the first level begin: the lowest tones have a column each, and each column above them
/// has a little more tones than the one before. They are ordinary weights, so training moves them.
/// </summary>
internal static class ToneScale
{
    /// <summary>The tone in the middle of each column.</summary>
    internal static double[] Middles(int bins, int columns, int apart)
    {
        if (apart < 1 || apart >= columns || columns >= bins) throw new ArgumentException($"{apart} of {bins} tones cannot stay apart in {columns} columns.");
        // The growth with which the last column ends at the last tone.
        double low = 1, high = 2;
        for (int i = 0; i < 60; i++)
        {
            double middle = (low + high) / 2, end = apart - 1, step = 1;
            for (int c = apart; c < columns && end < bins; c++) end += step *= middle;
            if (end < bins - 1) low = middle; else high = middle;
        }
        var middles = new double[columns];
        double width = 1;
        for (int c = 0; c < columns; c++) middles[c] = c < apart ? c : middles[c - 1] + (width *= high);
        return middles;
    }

    /// <summary>From tones to columns: a column is the mean of its tones, and most of those in its middle.</summary>
    public static void Closer(WidthLinearLayer layer, int bins, int columns, int apart)
    {
        var shares = Shares(bins, columns, apart);
        for (int c = 0; c < columns; c++)
        {
            float sum = 0;
            for (int b = 0; b < bins; b++) sum += shares[b, c];
            for (int b = 0; b < bins; b++) layer.Weight.Data[b * columns + c] = shares[b, c] / sum;
        }
        Array.Clear(layer.Bias.Data);
    }

    /// <summary>And back: a tone lies between two columns.</summary>
    public static void Wider(WidthLinearLayer layer, int bins, int columns, int apart)
    {
        var shares = Shares(bins, columns, apart);
        for (int b = 0; b < bins; b++)
            for (int c = 0; c < columns; c++) layer.Weight.Data[c * bins + b] = shares[b, c];
        Array.Clear(layer.Bias.Data);
    }

    /// <summary>How much of each tone belongs to each column, together one for a tone.</summary>
    private static float[,] Shares(int bins, int columns, int apart)
    {
        var middles = Middles(bins, columns, apart);
        var shares = new float[bins, columns];
        for (int b = 0, c = 0; b < bins; b++)
        {
            while (c < columns - 2 && middles[c + 1] <= b) c++;
            double on = Math.Clamp((b - middles[c]) / (middles[c + 1] - middles[c]), 0, 1);
            (shares[b, c], shares[b, c + 1]) = ((float)(1 - on), (float)on);
        }
        return shares;
    }
}
