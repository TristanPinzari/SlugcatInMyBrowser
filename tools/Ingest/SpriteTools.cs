using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using RainWorldDesktopPet.RainWorld;

namespace SlugcatIngest
{
    /// <summary>
    /// Sprite sheet commands for using your own sprites (none of them need Rain World):
    ///   unpack: a .simmatlas into its sheet .png and sprite list .txt, to edit
    ///     with ordinary image tools;
    ///   pack: a sheet .png and its sprite list .txt into a .simmatlas (by
    ///     default assets/ingested/custom-[name].simmatlas);
    ///   mod: every sprite sheet in a Rain World mod's folder (atlases/*.png +
    ///     *.txt) into .simmatlas files.
    /// Sheets in assets/ingested load in order (the game's first, then the
    /// others by name), and a later sheet replaces same-named sprites, so an
    /// extra sheet overrides the game's sprites without changing them.
    /// </summary>
    internal static class SpriteTools
    {
        public static void Unpack(string atlasPath, string outputFolder)
        {
            byte[] data = File.ReadAllBytes(atlasPath);
            SimmAtlasFile atlas = SimmAtlasFile.Read(data, atlasPath);
            byte[] png = new byte[atlas.PngLength];
            Buffer.BlockCopy(data, atlas.PngOffset, png, 0, atlas.PngLength);
            int width, height;
            Png.ReadSize(png, atlasPath, out width, out height);

            Directory.CreateDirectory(outputFolder);
            string pngPath = Path.Combine(outputFolder, atlas.Name + ".png");
            string listPath = Path.Combine(outputFolder, atlas.Name + ".txt");
            File.WriteAllBytes(pngPath, png);
            File.WriteAllText(listPath, AtlasJson.Serialize(atlas.Elements, atlas.Name + ".png", width, height));
            Console.WriteLine(atlasPath + ": " + width + "x" + height + ", " + atlas.Elements.Count + " sprites ->");
            Console.WriteLine("  " + pngPath);
            Console.WriteLine("  " + listPath);
        }

        public static void Pack(string pngPath, string listPath, string outputPath)
        {
            byte[] png = File.ReadAllBytes(pngPath);
            int width, height;
            Png.ReadSize(png, pngPath, out width, out height);
            List<string> rotated = new List<string>();
            List<AtlasElement> elements = AtlasJson.Parse(File.ReadAllText(listPath), listPath, width, height, rotated);
            WarnRotated(listPath, rotated);
            string name = Path.GetFileNameWithoutExtension(outputPath);
            SimmAtlasWriter.WriteVerified(outputPath, name, elements, png);
            Console.WriteLine(pngPath + " + " + Path.GetFileName(listPath) + ": " + elements.Count + " sprites -> " + outputPath);
        }

        /// <summary>
        /// Converts the mod's sprite sheets: each .txt or .json sprite list with
        /// a .png of the same name beside it. They're written as
        /// mod-[mod id]-[sheet].simmatlas, which load after the game's sheets.
        /// </summary>
        public static void ConvertMod(string modFolder, string outputFolder)
        {
            if (!Directory.Exists(modFolder)) throw new DirectoryNotFoundException("Mod folder not found: " + modFolder);
            string mod = Slug(ModId(modFolder));
            int converted = 0;
            IEnumerable<string> lists = Directory.EnumerateFiles(modFolder, "*.*", SearchOption.AllDirectories)
                .Where((path) => path.EndsWith(".txt", StringComparison.OrdinalIgnoreCase) ||
                                 path.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                .OrderBy((path) => path, StringComparer.Ordinal);
            foreach (string listPath in lists)
            {
                string pngPath = Path.ChangeExtension(listPath, ".png");
                if (!File.Exists(pngPath)) continue;
                string json = File.ReadAllText(listPath);
                if (!AtlasJson.IsAtlas(json)) continue; // e.g. modinfo.json
                string sheet = Slug(Path.GetFileNameWithoutExtension(listPath));
                string outputPath = Path.Combine(outputFolder, "mod-" + mod + "-" + sheet + ".simmatlas");
                try
                {
                    Pack(pngPath, listPath, outputPath);
                    converted++;
                }
                catch (InvalidDataException exception)
                {
                    Console.WriteLine("  skipped " + listPath + ": " + exception.Message);
                }
            }
            if (converted == 0)
                throw new InvalidDataException("No sprite sheets (a .png with a .txt or .json sprite list) found in " + modFolder);
            Console.WriteLine(converted + " sprite sheet(s) converted. Sprites with the game's names replace the game's; " +
                "delete the mod-" + mod + "-*.simmatlas files to undo.");
        }

        /// <summary>The mod's id from its modinfo.json, else its folder name.</summary>
        private static string ModId(string modFolder)
        {
            string info = Path.Combine(modFolder, "modinfo.json");
            if (File.Exists(info))
            {
                try
                {
                    using (JsonDocument document = JsonDocument.Parse(File.ReadAllText(info)))
                    {
                        JsonElement id;
                        if (document.RootElement.ValueKind == JsonValueKind.Object &&
                            document.RootElement.TryGetProperty("id", out id) && id.ValueKind == JsonValueKind.String &&
                            !string.IsNullOrWhiteSpace(id.GetString()))
                            return id.GetString();
                    }
                }
                catch (JsonException)
                {
                    // fall back to the folder name
                }
            }
            return new DirectoryInfo(modFolder).Name;
        }

        /// <summary>Letters, digits, dots and dashes only, for file names.</summary>
        private static string Slug(string text)
        {
            char[] chars = text.Trim().ToLowerInvariant()
                .Select((c) => char.IsLetterOrDigit(c) || c == '.' || c == '-' ? c : '-').ToArray();
            string slug = new string(chars).Trim('-');
            return slug.Length > 0 ? slug : "sprites";
        }

        private static void WarnRotated(string listPath, List<string> rotated)
        {
            if (rotated.Count == 0) return;
            Console.WriteLine("  " + Path.GetFileName(listPath) + ": " + rotated.Count +
                " rotated sprite(s) left out (not supported; repack the sheet without rotation): " +
                string.Join(", ", rotated.Take(8)) + (rotated.Count > 8 ? ", ..." : ""));
        }
    }
}
