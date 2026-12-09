using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using RainWorldDesktopPet.RainWorld;

namespace SlugcatIngest
{
    /// <summary>
    /// Writes .simmatlas files: this project's sprite sheet format (a sprite list
    /// plus the sheet's PNG in one file; layout documented in SimmAtlasFile in
    /// src/SlugcatCore/RainWorld, which reads it).
    /// </summary>
    internal static class SimmAtlasWriter
    {
        public static byte[] Write(string name, List<AtlasElement> elements, byte[] png)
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

        /// <summary>Writes the file, then reads it back with the simulation's reader to check it.</summary>
        public static void WriteVerified(string path, string name, List<AtlasElement> elements, byte[] png)
        {
            string folder = Path.GetDirectoryName(Path.GetFullPath(path));
            if (!string.IsNullOrEmpty(folder)) Directory.CreateDirectory(folder);
            File.WriteAllBytes(path, Write(name, elements, png));
            SimmAtlasFile check = SimmAtlasFile.Read(File.ReadAllBytes(path), path);
            if (check.Elements.Count != elements.Count || check.PngLength != png.Length)
                throw new InvalidDataException("Written atlas did not read back correctly: " + path);
        }

        private static void WriteRectangle(BinaryWriter writer, Rectangle value)
        {
            writer.Write(value.X);
            writer.Write(value.Y);
            writer.Write(value.Width);
            writer.Write(value.Height);
        }
    }
}
