using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.Json;
using RainWorldDesktopPet.RainWorld;

namespace SlugcatIngest
{
    /// <summary>
    /// Reads and writes Futile/TexturePacker atlas descriptions ("frames"
    /// object): the sprite lists of Rain World's sprite sheets and of mods'
    /// (atlases/*.txt), with the same validation the original desktop loader used.
    /// </summary>
    internal static class AtlasJson
    {
        /// <summary>Whether the text looks like an atlas description (a JSON object with "frames").</summary>
        public static bool IsAtlas(string json)
        {
            try
            {
                using (JsonDocument document = JsonDocument.Parse(json))
                {
                    JsonElement frames;
                    return document.RootElement.ValueKind == JsonValueKind.Object &&
                        document.RootElement.TryGetProperty("frames", out frames) &&
                        frames.ValueKind == JsonValueKind.Object;
                }
            }
            catch (JsonException)
            {
                return false;
            }
        }

        /// <param name="skippedRotated">
        /// If given, rotated sprites (which the simulation can't draw) are left
        /// out and their names added here; otherwise they're an error.
        /// </param>
        public static List<AtlasElement> Parse(string json, string source, int imageWidth, int imageHeight,
            ICollection<string> skippedRotated = null)
        {
            using (JsonDocument document = JsonDocument.Parse(json))
            {
                JsonElement frames;
                if (document.RootElement.ValueKind != JsonValueKind.Object ||
                    !document.RootElement.TryGetProperty("frames", out frames) ||
                    frames.ValueKind != JsonValueKind.Object)
                    throw new InvalidDataException("Atlas metadata has no frames object: " + source);

                List<AtlasElement> elements = new List<AtlasElement>();
                foreach (JsonProperty item in frames.EnumerateObject())
                {
                    JsonElement record = item.Value;
                    if (record.ValueKind != JsonValueKind.Object) continue;
                    AtlasElement element = new AtlasElement();
                    element.Name = item.Name;
                    element.Frame = ReadRectangle(record, "frame");
                    JsonElement value;
                    element.SpriteSource = record.TryGetProperty("spriteSourceSize", out value)
                        ? ReadRectangle(record, "spriteSourceSize")
                        : new Rectangle(0, 0, element.Frame.Width, element.Frame.Height);
                    element.SourceSize = record.TryGetProperty("sourceSize", out value)
                        ? new Size(ReadInt(value, "w"), ReadInt(value, "h"))
                        : element.Frame.Size;
                    if (record.TryGetProperty("rotated", out value) && value.ValueKind == JsonValueKind.True)
                    {
                        if (skippedRotated == null)
                            throw new InvalidDataException("Rotated atlas elements are not supported: " + item.Name);
                        skippedRotated.Add(item.Name);
                        continue;
                    }
                    Validate(element, imageWidth, imageHeight);
                    elements.Add(element);
                }
                if (elements.Count == 0)
                    throw new InvalidDataException("Atlas metadata contains no usable frames: " + source);
                return elements;
            }
        }

        /// <summary>
        /// The sprite list in the same format (what Rain World and its mods use),
        /// sorted by name, for editing a sheet with ordinary tools and packing it again.
        /// </summary>
        public static string Serialize(List<AtlasElement> elements, string imageFile, int imageWidth, int imageHeight)
        {
            List<AtlasElement> sorted = new List<AtlasElement>(elements);
            sorted.Sort((a, b) => string.CompareOrdinal(a.Name, b.Name));
            using (MemoryStream buffer = new MemoryStream())
            {
                using (Utf8JsonWriter writer = new Utf8JsonWriter(buffer, new JsonWriterOptions { Indented = true }))
                {
                    writer.WriteStartObject();
                    writer.WriteStartObject("frames");
                    foreach (AtlasElement element in sorted)
                    {
                        writer.WriteStartObject(element.Name);
                        WriteRectangle(writer, "frame", element.Frame);
                        writer.WriteBoolean("rotated", false);
                        writer.WriteBoolean("trimmed", element.SpriteSource.Size != element.SourceSize);
                        WriteRectangle(writer, "spriteSourceSize", element.SpriteSource);
                        writer.WriteStartObject("sourceSize");
                        writer.WriteNumber("w", element.SourceSize.Width);
                        writer.WriteNumber("h", element.SourceSize.Height);
                        writer.WriteEndObject();
                        writer.WriteEndObject();
                    }
                    writer.WriteEndObject();
                    writer.WriteStartObject("meta");
                    writer.WriteString("app", "SlugcatInMyWebsite tools/Ingest");
                    writer.WriteString("image", imageFile);
                    writer.WriteString("format", "RGBA8888");
                    writer.WriteStartObject("size");
                    writer.WriteNumber("w", imageWidth);
                    writer.WriteNumber("h", imageHeight);
                    writer.WriteEndObject();
                    writer.WriteString("scale", "1");
                    writer.WriteEndObject();
                    writer.WriteEndObject();
                }
                return Encoding.UTF8.GetString(buffer.ToArray());
            }
        }

        private static void WriteRectangle(Utf8JsonWriter writer, string key, Rectangle value)
        {
            writer.WriteStartObject(key);
            writer.WriteNumber("x", value.X);
            writer.WriteNumber("y", value.Y);
            writer.WriteNumber("w", value.Width);
            writer.WriteNumber("h", value.Height);
            writer.WriteEndObject();
        }

        private static void Validate(AtlasElement element, int width, int height)
        {
            Rectangle frame = element.Frame;
            if (frame.X < 0 || frame.Y < 0 || frame.Width <= 0 || frame.Height <= 0 ||
                (long)frame.X + frame.Width > width || (long)frame.Y + frame.Height > height)
                throw new InvalidDataException("Atlas frame is outside the image: " + element.Name);
            Rectangle source = element.SpriteSource;
            if (element.SourceSize.Width <= 0 || element.SourceSize.Height <= 0 ||
                source.X < 0 || source.Y < 0 ||
                source.Width != frame.Width || source.Height != frame.Height ||
                (long)source.X + source.Width > element.SourceSize.Width ||
                (long)source.Y + source.Height > element.SourceSize.Height)
                throw new InvalidDataException("Atlas source rectangle is invalid: " + element.Name);
        }

        private static Rectangle ReadRectangle(JsonElement parent, string key)
        {
            JsonElement value;
            if (!parent.TryGetProperty(key, out value) || value.ValueKind != JsonValueKind.Object)
                throw new InvalidDataException("Invalid rectangle: " + key);
            return new Rectangle(ReadInt(value, "x"), ReadInt(value, "y"), ReadInt(value, "w"), ReadInt(value, "h"));
        }

        private static int ReadInt(JsonElement value, string key)
        {
            JsonElement number;
            if (!value.TryGetProperty(key, out number) || number.ValueKind != JsonValueKind.Number)
                throw new InvalidDataException("Missing number: " + key);
            return (int)Math.Round(number.GetDouble());
        }
    }
}
