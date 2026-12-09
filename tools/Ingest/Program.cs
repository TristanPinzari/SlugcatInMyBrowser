using System;
using System.Collections.Generic;
using System.IO;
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
    ///
    /// Sprite sheet commands (SpriteTools; no Rain World needed):
    ///   dotnet run --project tools/Ingest -- unpack <file.simmatlas> [--out folder]
    ///   dotnet run --project tools/Ingest -- pack <sheet.png> <sprites.txt> [--out file.simmatlas]
    ///   dotnet run --project tools/Ingest -- mod "<mod folder>" [--out folder]
    /// </summary>
    internal static class Program
    {
        // Later atlases override earlier ones in the simulation's catalog.
        private static readonly string[] AtlasNames = { "rainWorld", "rainworldmsc" };

        private static int Main(string[] args)
        {
            try
            {
                if (args.Length > 0 && !args[0].StartsWith("-", StringComparison.Ordinal))
                    return RunCommand(args);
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
                    SimmAtlasWriter.WriteVerified(path, name, elements, png);
                    Console.WriteLine(name + ": " + texture.Width + "x" + texture.Height + ", " +
                        elements.Count + " sprites -> " + path + " (" + new FileInfo(path).Length + " bytes)");
                }
            }
        }

        /// <summary>unpack / pack / mod (see the summary above).</summary>
        private static int RunCommand(string[] args)
        {
            string command = args[0].ToLowerInvariant();
            string root = FindRepositoryRoot();
            string ingested = Path.Combine(root, "assets", "ingested");
            if (command == "unpack" && args.Length >= 2)
            {
                SpriteTools.Unpack(args[1], Option(args, "--out") ?? Path.Combine(root, "assets", "unpacked"));
                return 0;
            }
            if (command == "pack" && args.Length >= 3)
            {
                // By default a separate custom-<name> sheet, which overrides the game's
                // sprites without changing its sheets (delete it to undo).
                string output = Option(args, "--out") ??
                    Path.Combine(ingested, "custom-" + Path.GetFileNameWithoutExtension(args[2]) + ".simmatlas");
                SpriteTools.Pack(args[1], args[2], output);
                Console.WriteLine("Run `npm run wasm` in web/site to use it (delete " + Path.GetFileName(output) + " to undo).");
                return 0;
            }
            if (command == "mod" && args.Length >= 2)
            {
                SpriteTools.ConvertMod(args[1], Option(args, "--out") ?? ingested);
                Console.WriteLine("Run `npm run wasm` in web/site to use them.");
                return 0;
            }
            Console.Error.WriteLine("Usage:");
            Console.Error.WriteLine("  dotnet run --project tools/Ingest -- unpack <file.simmatlas> [--out folder]");
            Console.Error.WriteLine("  dotnet run --project tools/Ingest -- pack <sheet.png> <sprites.txt> [--out file.simmatlas]");
            Console.Error.WriteLine("  dotnet run --project tools/Ingest -- mod \"<mod folder>\" [--out folder]");
            return 2;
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
