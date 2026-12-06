using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text.Json;
using RainWorldDesktopPet.RainWorld;

namespace SlugcatIngest
{
    /// <summary>
    /// Parses a Futile/TexturePacker atlas description ("frames" object) into
    /// atlas elements, with the same validation the original desktop loader used.
    /// </summary>
    internal static class AtlasJson
    {
        public static List<AtlasElement> Parse(string json, string source, int imageWidth, int imageHeight)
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
                        throw new InvalidDataException("Rotated atlas elements are not supported: " + item.Name);
                    Validate(element, imageWidth, imageHeight);
                    elements.Add(element);
                }
                if (elements.Count == 0)
                    throw new InvalidDataException("Atlas metadata contains no usable frames: " + source);
                return elements;
            }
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
