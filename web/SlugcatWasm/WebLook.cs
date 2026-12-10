using System;
using System.Collections.Generic;
using System.Drawing;
using RainWorldDesktopPet.Graphics;
using RainWorldDesktopPet.Workshop;

namespace SlugcatWasm
{
    /// <summary>
    /// What a Slugcat wears, as Dress My Slugcat (DMS) customizes it: for each
    /// body part (HEAD, BODY, TAIL, ...) the skin it's drawn from (else the
    /// game's sprites) and a color (else the skin's default color for it, or
    /// the Slugcat's own), and the tail's shape (else the character's tail).
    /// A whole skin is a look with each of its parts from that skin.
    /// </summary>
    internal sealed class WebLook
    {
        private readonly Dictionary<string, WebSkin> partSkins = new Dictionary<string, WebSkin>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, Color> colors = new Dictionary<string, Color>(StringComparer.OrdinalIgnoreCase);
        private readonly HashSet<string> hidden = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        /// <summary>DMS's built-in empty sheet: a part "drawn" from it isn't drawn at all.</summary>
        public const string EmptySkinId = "dressmyslugcat.empty";

        /// <summary>The custom tail (DmsTail), or null for the character's own.</summary>
        public SlugcatTailProfile Tail { get; private set; }
        private double[] tailShape = new double[0];

        public bool IsEmpty { get { return partSkins.Count == 0 && colors.Count == 0 && hidden.Count == 0 && Tail == null && !AsymmetricTail; } }

        /// <summary>
        /// DMS's asymmetric tail: the tail skin's TailTexture holds three bands
        /// (stacked, for the tail seen from one side, the middle and the other
        /// side), and the tail shows the third that fits which way it's swung
        /// (DrawCommandBuffer.DrawTail).
        /// </summary>
        public bool AsymmetricTail { get; set; }

        /// <summary>Whether the part isn't drawn (DMS's empty sheet).</summary>
        public bool IsHidden(string part) { return part != null && hidden.Contains(part); }

        /// <summary>Hides the part (DMS's empty sheet).</summary>
        public void HidePart(string part)
        {
            partSkins.Remove(part);
            colors.Remove(part);
            hidden.Add(part);
        }

        /// <param name="skin">The skin the part is drawn from, or null for the game's sprites.</param>
        /// <param name="color">The part's color, or null for the default one.</param>
        public void SetPart(string part, WebSkin skin, Color? color)
        {
            if (skin != null) partSkins[part] = skin;
            else partSkins.Remove(part);
            if (color.HasValue) colors[part] = color.Value;
            else colors.Remove(part);
        }

        /// <summary>
        /// The tail shape as DMS's sliders give it: length (segments), wideness,
        /// roundness; empty for the character's own tail. Keeps the same tail
        /// (no rebuild) when `previous` had the same shape.
        /// </summary>
        public void SetTailShape(double[] shape, WebLook previous)
        {
            if (shape == null || shape.Length < 3)
            {
                Tail = null;
                tailShape = new double[0];
                return;
            }
            tailShape = new[] { shape[0], shape[1], shape[2] };
            Tail = previous != null && previous.Tail != null && SameShape(previous.tailShape, tailShape)
                ? previous.Tail
                : DmsTail((int)Math.Round(shape[0]), shape[1], shape[2]);
        }

        private static bool SameShape(double[] a, double[] b)
        {
            if (a.Length != b.Length) return false;
            for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
            return true;
        }

        /// <summary>
        /// DMS's custom tail (PlayerGraphicsHooks.GetSegmentRadius): `length`
        /// segments (2 to 15) whose radii go from 6 at the root to 1 at the tip,
        /// thinning faster as wideness (0.1 to 10) goes down, and bulging
        /// mid-tail with roundness (0.1 to 1.5). The game's own segment lengths.
        /// </summary>
        public static SlugcatTailProfile DmsTail(int length, double wideness, double roundness)
        {
            length = Math.Max(2, Math.Min(15, length));
            wideness = Math.Max(0.1, Math.Min(10.0, wideness));
            roundness = Math.Max(0.1, Math.Min(1.5, roundness));
            double[] radii = new double[length];
            double[] lengths = new double[length];
            for (int i = 0; i < length; i++)
            {
                double along = Math.Pow((i + 1) / (double)length, wideness);
                radii[i] = (6.0 + (1.0 - 6.0) * along) * (1.0 + Math.Sin(i / (double)length * Math.PI) * roundness);
                lengths[i] = i == 0 ? 4.0 : 7.0;
            }
            return new SlugcatTailProfile("DmsTail", radii, lengths, radii[0]);
        }

        /// <summary>A skin was reloaded (replacement) or removed (null): parts drawn from it follow.</summary>
        public void ReplaceSkin(WebSkin old, WebSkin replacement)
        {
            foreach (string part in new List<string>(partSkins.Keys))
            {
                if (partSkins[part] != old) continue;
                if (replacement != null) partSkins[part] = replacement;
                else partSkins.Remove(part);
            }
        }

        /// <summary>
        /// Finds a sprite's part, and the skin's sprite for it if the part is
        /// drawn from a skin that has it (false: draw the game's sprite).
        /// </summary>
        /// <param name="slugcatId">The pose's OriginalSlugcatId, or "Slugpup" for the pup look.</param>
        public bool Resolve(string element, string slugcatId, DmsSpriteSide side,
            out string part, out WebSkin skin, out WebSkin.Sprite sprite)
        {
            part = null;
            skin = null;
            sprite = null;
            if (partSkins.Count == 0 && colors.Count == 0 && hidden.Count == 0) return false;
            string generic = DmsParts.ToGenericElement(element, slugcatId);
            part = DmsParts.PartForElement(generic);
            if (part == null || !partSkins.TryGetValue(part, out skin)) return false;
            if (skin.TryGetSprite(generic, part, side, out sprite)) return true;
            skin = null;
            return false;
        }

        /// <summary>
        /// The color to tint a part's sprite with: the look's color for the
        /// part; else, for a skin's sprite, the skin's default color for the
        /// part, or white for sprites drawn in color (they keep their own
        /// colors); else the Slugcat's own color. Keeps fallback's alpha.
        /// </summary>
        public Color Tint(string part, WebSkin skin, WebSkin.Sprite sprite, Color fallback)
        {
            Color color;
            if (part != null && colors.TryGetValue(part, out color))
                return Color.FromArgb(fallback.A, color.R, color.G, color.B);
            if (skin == null) return fallback;
            if (skin.TryGetPartColor(part, out color))
                return Color.FromArgb(fallback.A, color.R, color.G, color.B);
            return sprite != null && sprite.Authored ? Color.FromArgb(fallback.A, 255, 255, 255) : fallback;
        }
    }
}
