using System;
using System.IO;
using System.IO.Compression;
using System.Text;

namespace SlugcatIngest
{
    /// <summary>
    /// Minimal lossless PNG writer for 8-bit RGBA images (no System.Drawing).
    /// </summary>
    internal static class Png
    {
        private static readonly uint[] CrcTable = BuildCrcTable();

        /// <summary>Width and height from a PNG file's header (IHDR), without decoding it.</summary>
        public static void ReadSize(byte[] png, string source, out int width, out int height)
        {
            byte[] signature = { 137, 80, 78, 71, 13, 10, 26, 10 };
            if (png.Length < 24) throw new InvalidDataException("Not a PNG image: " + source);
            for (int i = 0; i < signature.Length; i++)
                if (png[i] != signature[i]) throw new InvalidDataException("Not a PNG image: " + source);
            if (Encoding.ASCII.GetString(png, 12, 4) != "IHDR")
                throw new InvalidDataException("PNG image has no header: " + source);
            width = (png[16] << 24) | (png[17] << 16) | (png[18] << 8) | png[19];
            height = (png[20] << 24) | (png[21] << 16) | (png[22] << 8) | png[23];
            if (width <= 0 || height <= 0) throw new InvalidDataException("PNG image has no size: " + source);
        }

        /// <param name="rgba">Top row first, 4 bytes per pixel (R, G, B, A).</param>
        public static byte[] Encode(int width, int height, byte[] rgba)
        {
            if (rgba.Length != checked(width * height * 4))
                throw new ArgumentException("Pixel buffer does not match the image size.", "rgba");

            // Each scanline: filter byte 0 (None) followed by the row.
            byte[] raw = new byte[(width * 4 + 1) * height];
            for (int y = 0; y < height; y++)
                Buffer.BlockCopy(rgba, y * width * 4, raw, y * (width * 4 + 1) + 1, width * 4);

            byte[] compressed;
            using (MemoryStream buffer = new MemoryStream())
            {
                using (ZLibStream zlib = new ZLibStream(buffer, CompressionLevel.SmallestSize, true))
                    zlib.Write(raw, 0, raw.Length);
                compressed = buffer.ToArray();
            }

            using (MemoryStream png = new MemoryStream())
            {
                png.Write(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }, 0, 8);
                byte[] header = new byte[13];
                WriteBigEndian(header, 0, (uint)width);
                WriteBigEndian(header, 4, (uint)height);
                header[8] = 8;  // bit depth
                header[9] = 6;  // color type: RGBA
                header[10] = 0; // compression
                header[11] = 0; // filter method
                header[12] = 0; // no interlace
                WriteChunk(png, "IHDR", header);
                WriteChunk(png, "IDAT", compressed);
                WriteChunk(png, "IEND", new byte[0]);
                return png.ToArray();
            }
        }

        private static void WriteChunk(Stream output, string type, byte[] data)
        {
            byte[] length = new byte[4];
            WriteBigEndian(length, 0, (uint)data.Length);
            output.Write(length, 0, 4);
            byte[] typeBytes = Encoding.ASCII.GetBytes(type);
            output.Write(typeBytes, 0, 4);
            output.Write(data, 0, data.Length);
            uint crc = 0xFFFFFFFFu;
            crc = Update(crc, typeBytes);
            crc = Update(crc, data);
            byte[] crcBytes = new byte[4];
            WriteBigEndian(crcBytes, 0, crc ^ 0xFFFFFFFFu);
            output.Write(crcBytes, 0, 4);
        }

        private static uint Update(uint crc, byte[] data)
        {
            for (int i = 0; i < data.Length; i++)
                crc = CrcTable[(crc ^ data[i]) & 0xFF] ^ (crc >> 8);
            return crc;
        }

        private static uint[] BuildCrcTable()
        {
            uint[] table = new uint[256];
            for (uint n = 0; n < 256; n++)
            {
                uint c = n;
                for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
                table[n] = c;
            }
            return table;
        }

        private static void WriteBigEndian(byte[] target, int offset, uint value)
        {
            target[offset] = (byte)(value >> 24);
            target[offset + 1] = (byte)(value >> 16);
            target[offset + 2] = (byte)(value >> 8);
            target[offset + 3] = (byte)value;
        }
    }
}
