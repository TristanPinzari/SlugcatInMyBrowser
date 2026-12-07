using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using RainWorldDesktopPet.RainWorld;

namespace SlugcatIngest
{
    /// <summary>
    /// Extracts Rain World's player atlases (base + More Slugcats) from a local
    /// install into .simmatlas files for the web page, plus the Slugcat sound
    /// effects into sound/ (skip with --no-sound):
    ///   dotnet run --project tools/Ingest [-- --rain-world "path"] [--out dir] [--no-sound]
    ///     [--push-to-meow "mod folder"]  (found automatically when installed)
    /// Default output: assets/ingested in the repository.
    /// </summary>
    internal static class Program
    {
        // Later atlases override earlier ones in the simulation's catalog.
        private static readonly string[] AtlasNames = { "rainWorld", "rainworldmsc" };

        private static int Main(string[] args)
        {
            try
            {
                string explicitPath = Option(args, "--rain-world");
                string output = Option(args, "--out") ?? Path.Combine(FindRepositoryRoot(), "assets", "ingested");
                RainWorldInstallation installation = new RainWorldLocator().Locate(explicitPath);
                if (installation == null)
                {
                    Console.Error.WriteLine("Rain World installation not found. Pass --rain-world \"<folder with RainWorld.exe>\".");
                    return 2;
                }
                Console.WriteLine("Reading " + installation.ResourcesAssetsPath);
                Directory.CreateDirectory(output);
                Ingest(installation, output);
                if (!HasFlag(args, "--no-sound")) SoundIngest.Run(installation, output, Option(args, "--push-to-meow"));
                Console.WriteLine("Done. Run `npm run wasm` in web/site to copy the atlases (and sounds) into the page.");
                return 0;
            }
            catch (Exception exception)
            {
                Console.Error.WriteLine("Ingestion failed: " + exception.Message);
                return 1;
            }
        }

        private static void Ingest(RainWorldInstallation installation, string output)
        {
            using (UnitySerializedFileReader reader = new UnitySerializedFileReader(installation.ResourcesAssetsPath))
            {
                for (int i = 0; i < AtlasNames.Length; i++)
                {
                    string name = AtlasNames[i];
                    UnityTextAssetInfo metadata;
                    UnityTexture2DInfo texture;
                    if (!reader.TryReadTextAsset(name, out metadata) || !reader.TryReadTexture2D(name, out texture))
                    {
                        if (i == 0) throw new InvalidDataException("resources.assets has no complete '" + name + "' atlas.");
                        Console.WriteLine(name + ": not present in this install, skipped.");
                        continue;
                    }

                    byte[] rgba = DxtDecoder.DecodeTexture(texture, reader.ReadTextureData(texture));
                    List<AtlasElement> elements = AtlasJson.Parse(metadata.Text, name, texture.Width, texture.Height);
                    byte[] png = Png.Encode(texture.Width, texture.Height, rgba);
                    string path = Path.Combine(output, name + ".simmatlas");
                    File.WriteAllBytes(path, Write(name, elements, png));

                    // Self-check with the same reader the simulation uses.
                    SimmAtlasFile check = SimmAtlasFile.Read(File.ReadAllBytes(path), path);
                    if (check.Elements.Count != elements.Count || check.PngLength != png.Length)
                        throw new InvalidDataException("Written atlas did not read back correctly: " + path);
                    Console.WriteLine(name + ": " + texture.Width + "x" + texture.Height + ", " +
                        elements.Count + " sprites -> " + path + " (" + new FileInfo(path).Length + " bytes)");
                }
            }
        }

        // Layout documented in SimmAtlasFile (src/SlugcatCore/RainWorld).
        private static byte[] Write(string name, List<AtlasElement> elements, byte[] png)
        {
            elements.Sort((a, b) => string.CompareOrdinal(a.Name, b.Name));
            using (MemoryStream buffer = new MemoryStream())
            {
                using (BinaryWriter writer = new BinaryWriter(buffer, Encoding.UTF8, true))
                {
                    writer.Write(SimmAtlasFile.Magic.ToCharArray());
                    writer.Write(name);
                    writer.Write(elements.Count);
                    foreach (AtlasElement element in elements)
                    {
                        writer.Write(element.Name);
                        WriteRectangle(writer, element.Frame);
                        WriteRectangle(writer, element.SpriteSource);
                        writer.Write(element.SourceSize.Width);
                        writer.Write(element.SourceSize.Height);
                    }
                    writer.Write(png.Length);
                    writer.Write(png);
                }
                return buffer.ToArray();
            }
        }

        private static void WriteRectangle(BinaryWriter writer, Rectangle value)
        {
            writer.Write(value.X);
            writer.Write(value.Y);
            writer.Write(value.Width);
            writer.Write(value.Height);
        }

        private static string FindRepositoryRoot()
        {
            for (DirectoryInfo dir = new DirectoryInfo(Directory.GetCurrentDirectory()); dir != null; dir = dir.Parent)
                if (Directory.Exists(Path.Combine(dir.FullName, "src", "SlugcatCore"))) return dir.FullName;
            return Directory.GetCurrentDirectory();
        }

        private static bool HasFlag(string[] args, string name)
        {
            foreach (string arg in args)
                if (string.Equals(arg, name, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        private static string Option(string[] args, string name)
        {
            for (int i = 0; i < args.Length - 1; i++)
                if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase)) return args[i + 1];
            return null;
        }
    }
}
