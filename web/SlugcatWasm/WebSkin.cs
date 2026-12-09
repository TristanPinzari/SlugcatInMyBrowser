using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using RainWorldDesktopPet.RainWorld;
using RainWorldDesktopPet.Workshop;

namespace SlugcatWasm
{
    /// <summary>
    /// A Dress My Slugcat (DMS) skin loaded by the page: its sprites by DMS's
    /// generic names (HeadA0, BodyA, PlayerArm3, TailTexture, ...), the
    /// "Left"/"Right"-prefixed variants of asymmetric parts, which body parts it
    /// fully provides, and its default colors. A Slugcat wearing it draws each
    /// part from the skin when the skin has the whole part, otherwise from the
    /// game's sprites, as DMS does.
    ///
    /// Ported from SlugcatInMyMonitor's DmsSkinCatalog (its desktop skin loader).
    /// </summary>
    internal sealed class WebSkin
    {
        public sealed class Sprite
        {
            public WebSpriteCatalog.Entry Entry;
            /// <summary>Drawn already colored (not grayscale): keeps its own colors instead of the Slugcat's.</summary>
            public bool Authored;
        }

        private readonly Dictionary<string, Sprite> sprites = new Dictionary<string, Sprite>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, Sprite> left = new Dictionary<string, Sprite>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, Sprite> right = new Dictionary<string, Sprite>(StringComparer.OrdinalIgnoreCase);
        private readonly HashSet<string> parts = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly HashSet<string> asymmetricParts = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, Color> partColors = new Dictionary<string, Color>(StringComparer.OrdinalIgnoreCase);

        public WebSkin(string id)
        {
            Id = id;
        }

        public string Id { get; private set; }

        /// <summary>The body parts the skin fully provides (HEAD, FACE, BODY, ARMS, HIPS, LEGS, TAIL, ...).</summary>
        public IEnumerable<string> Parts { get { return parts; } }

        /// <param name="rects">Per sprite: frame x, y, w, h; spriteSourceSize x, y, w, h; sourceSize w, h.</param>
        /// <param name="authored">Per sprite: 1 if drawn in color (see Sprite.Authored).</param>
        public void AddSheet(int atlasIndex, string[] names, int[] rects, int[] authored)
        {
            for (int i = 0; i < names.Length && (i + 1) * 10 <= rects.Length; i++)
            {
                int r = i * 10;
                string name = names[i];
                if (name.EndsWith(".png", StringComparison.OrdinalIgnoreCase)) name = name.Substring(0, name.Length - 4);
                AtlasElement element = new AtlasElement
                {
                    Name = name,
                    Frame = new Rectangle(rects[r], rects[r + 1], rects[r + 2], rects[r + 3]),
                    SpriteSource = new Rectangle(rects[r + 4], rects[r + 5], rects[r + 6], rects[r + 7]),
                    SourceSize = new Size(rects[r + 8], rects[r + 9]),
                };
                Sprite sprite = new Sprite
                {
                    Entry = new WebSpriteCatalog.Entry { AtlasIndex = atlasIndex, Element = element },
                    Authored = i < authored.Length && authored[i] != 0,
                };
                if (name.StartsWith("Left", StringComparison.OrdinalIgnoreCase) && name.Length > 4)
                    left[name.Substring(4)] = sprite;
                else if (name.StartsWith("Right", StringComparison.OrdinalIgnoreCase) && name.Length > 5)
                    right[name.Substring(5)] = sprite;
                else
                    sprites[name] = sprite;
            }
        }

        /// <summary>A part's default color from the skin's metadata.json (pure white means "none").</summary>
        public void SetPartColor(string part, Color color)
        {
            if (color.A > 0 && !(color.R == 255 && color.G == 255 && color.B == 255)) partColors[part] = color;
        }

        /// <summary>After all sheets: works out which parts the skin fully provides.</summary>
        public void Finish()
        {
            parts.Clear();
            asymmetricParts.Clear();
            foreach (KeyValuePair<string, string[]> group in DmsParts.Required)
            {
                if (group.Value.All(sprites.ContainsKey)) parts.Add(group.Key);
                if (group.Value.All((name) => left.ContainsKey(name) && right.ContainsKey(name)))
                {
                    asymmetricParts.Add(group.Key);
                    parts.Add(group.Key);
                }
            }
        }

        /// <summary>The skin's sprite for a sprite the Slugcat draws, if the skin provides its part.</summary>
        /// <param name="slugcatId">The pose's OriginalSlugcatId, or "Slugpup" for the pup look.</param>
        public bool TryGetSprite(string element, string slugcatId, DmsSpriteSide side, out Sprite sprite, out string part)
        {
            sprite = null;
            string generic = DmsParts.ToGenericElement(element, slugcatId);
            part = DmsParts.PartForElement(generic);
            if (part == null || !parts.Contains(part)) return false;
            if (asymmetricParts.Contains(part))
            {
                if (side == DmsSpriteSide.Left && left.TryGetValue(generic, out sprite)) return true;
                if (side == DmsSpriteSide.Right && right.TryGetValue(generic, out sprite)) return true;
            }
            return sprites.TryGetValue(generic, out sprite) || left.TryGetValue(generic, out sprite);
        }

        /// <summary>
        /// The color to tint a skin sprite with: the part's default color from
        /// the skin if it has one, white for sprites drawn in color (they keep
        /// their own colors), else the Slugcat's own color.
        /// </summary>
        public Color ResolveTint(Sprite sprite, string part, Color fallback)
        {
            Color color;
            if (part != null && partColors.TryGetValue(part, out color))
                return Color.FromArgb(fallback.A, color.R, color.G, color.B);
            return sprite.Authored ? Color.FromArgb(fallback.A, 255, 255, 255) : fallback;
        }
    }

    /// <summary>
    /// Dress My Slugcat's body parts: which sprites make up each, and how
    /// character-specific sprite names map to DMS's generic ones.
    /// </summary>
    internal static class DmsParts
    {
        public static readonly Dictionary<string, string[]> Required = BuildRequired();

        private static readonly Dictionary<string, string> PartByElement = BuildPartByElement();

        private static Dictionary<string, string[]> BuildRequired()
        {
            Dictionary<string, string[]> result = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);
            result["HEAD"] = Enumerable.Range(0, 18).Select((i) => "HeadA" + i).ToArray();
            result["FACE"] = Enumerable.Range(0, 9).Select((i) => "FaceA" + i)
                .Concat(Enumerable.Range(0, 9).Select((i) => "FaceB" + i))
                .Concat(new[] { "FaceDead", "FaceStunned" }).ToArray();
            result["BODY"] = new[] { "BodyA" };
            result["ARMS"] = Enumerable.Range(0, 13).Select((i) => "PlayerArm" + i)
                .Concat(new[] { "OnTopOfTerrainHand", "OnTopOfTerrainHand2" }).ToArray();
            result["HIPS"] = new[] { "HipsA" };
            result["LEGS"] = Enumerable.Range(0, 7).Select((i) => "LegsA" + i)
                .Concat(new[] { "LegsAAir0", "LegsAAir1" })
                .Concat(Enumerable.Range(0, 7).Select((i) => "LegsAClimbing" + i))
                .Concat(Enumerable.Range(0, 6).Select((i) => "LegsACrawling" + i))
                .Concat(Enumerable.Range(0, 7).Select((i) => "LegsAOnPole" + i))
                .Concat(new[] { "LegsAPole", "LegsAVerticalPole", "LegsAWall" }).ToArray();
            result["TAIL"] = new[] { "TailTexture" };
            result["FACESCAR"] = new[] { "MushroomA" };
            result["GILLS"] = new[] { "LizardScaleA3", "LizardScaleB3" };
            result["TAILSPECKLES"] = new[] { "tinyStar" };
            result["ASCENSION"] = new[] { "guardEye", "WormEye" };
            result["PIXEL"] = new[] { "pixel" };
            return result;
        }

        private static Dictionary<string, string> BuildPartByElement()
        {
            Dictionary<string, string> result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (KeyValuePair<string, string[]> group in Required)
                foreach (string element in group.Value)
                    result[element] = group.Key;
            return result;
        }

        public static string PartForElement(string element)
        {
            string part;
            return element != null && PartByElement.TryGetValue(element, out part) ? part : null;
        }

        /// <summary>
        /// DMS skins only provide the generic HeadA/FaceA/FaceB sprites; the game
        /// uses other names for some characters (Slugpup HeadC/PFace, Saint
        /// HeadB, Artificer FaceC/FaceD), which map back to them.
        /// </summary>
        public static string ToGenericElement(string element, string slugcatId)
        {
            if (string.IsNullOrEmpty(element)) return element;
            if (element.EndsWith(".png", StringComparison.OrdinalIgnoreCase)) element = element.Substring(0, element.Length - 4);
            if (string.Equals(slugcatId, "Slugpup", StringComparison.OrdinalIgnoreCase))
            {
                if (element.StartsWith("HeadC", StringComparison.OrdinalIgnoreCase)) return "HeadA" + element.Substring(5);
                if (element.StartsWith("PFaceA", StringComparison.OrdinalIgnoreCase)) return "FaceA" + element.Substring(6);
                if (element.StartsWith("PFaceB", StringComparison.OrdinalIgnoreCase)) return "FaceB" + element.Substring(6);
            }
            if (string.Equals(slugcatId, "Saint", StringComparison.OrdinalIgnoreCase) &&
                element.StartsWith("HeadB", StringComparison.OrdinalIgnoreCase))
                return "HeadA" + element.Substring(5);
            if (string.Equals(slugcatId, "Artificer", StringComparison.OrdinalIgnoreCase))
            {
                if (element.StartsWith("FaceC", StringComparison.OrdinalIgnoreCase)) return "FaceA" + element.Substring(5);
                if (element.StartsWith("FaceD", StringComparison.OrdinalIgnoreCase)) return "FaceB" + element.Substring(5);
            }
            return element;
        }
    }
}
