using System;
using System.Collections.Generic;
using System.Drawing;
using RainWorldDesktopPet.Core;
using RainWorldDesktopPet.Graphics;
using RainWorldDesktopPet.Workshop;

namespace SlugcatWasm
{
    /// <summary>
    /// Records SlugcatSpriteComposer draw calls as a flat list of numbers for the
    /// browser to replay on a 2D canvas (see web/site/src/slugcat/renderer.ts).
    ///
    /// Frame layout:  petCount, then per pet:
    ///   scale, offsetX, offsetY, commandLength, commands...
    /// Character-space point p maps to viewport CSS pixels as p * scale + offset.
    ///
    /// Commands (opcode first; colors are ARGB as a signed 32-bit integer):
    ///   1 SPRITE    atlas, fx, fy, fw, fh, x, y, rotationDeg, scaleX, scaleY, lx, ly, argb
    ///               translate(x,y) rotate scale, then draw atlas source (fx,fy,fw,fh)
    ///               at local rect (lx, ly, fw, fh), tinted (multiplied) by argb
    ///   2 TRIANGLES argb, count, count * (x1,y1,x2,y2,x3,y3)
    ///   3 POLYGON   argb, n, n * (x,y)
    ///   4 POLYLINE  argb, width, n, n * (x,y)
    ///   5 CIRCLE    argb, x, y, radius
    ///   6 EMBED     on (1/0): while on, hide what falls inside terrain elements
    ///               (a spear lodged in a wall or the ground)
    ///   7 TEXTURED_TAIL  atlas, fx, fy, fw, fh, argb, 15 * (x, y)
    ///               the tail mesh (SlugcatSpriteComposer.TailTriangles) with a
    ///               skin's TailTexture (atlas source fx,fy,fw,fh) stretched
    ///               over it: vertex i < 14 at u = (i / 2) / 7, v = i % 2, the
    ///               tip (14) at u = 1, v = 0.5; tinted (multiplied) by argb
    /// </summary>
    internal sealed class DrawCommandBuffer : ISlugcatSpriteSink
    {
        public const int OpSprite = 1;
        public const int OpTriangles = 2;
        public const int OpPolygon = 3;
        public const int OpPolyline = 4;
        public const int OpCircle = 5;
        public const int OpEmbed = 6;
        public const int OpTexturedTail = 7;

        private readonly List<double> data = new List<double>(4096);
        private readonly WebSpriteCatalog catalog;
        private int petLengthIndex = -1;
        private Vec2 viewOrigin;
        private double opacity = 1.0;
        private Color eyeColor;
        // The current pet's DMS skin (null: the game's sprites) and the id its
        // sprite names map from (WebSkin.TryGetSprite).
        private WebSkin skin;
        private string skinSlugcatId;

        public DrawCommandBuffer(WebSpriteCatalog catalog)
        {
            this.catalog = catalog;
        }

        /// <param name="viewOrigin">Page position of the viewport's top-left: the
        /// simulation is in page pixels, the canvas in viewport pixels.</param>
        public void BeginFrame(int petCount, Vec2 viewOrigin)
        {
            this.viewOrigin = viewOrigin;
            data.Clear();
            data.Add(petCount);
        }

        public void BeginPet(SlugcatPose pose, WebSkin petSkin)
        {
            skin = petSkin;
            skinSlugcatId = pose.RenderAsPup ? "Slugpup" : pose.OriginalSlugcatId;
            Vec2 offset = pose.CharacterRenderOffset - viewOrigin;
            opacity = Math.Max(0.0, Math.Min(1.0, pose.Opacity));
            eyeColor = pose.VisualEyeColor;
            data.Add(pose.CharacterRenderScale);
            data.Add(offset.X);
            data.Add(offset.Y);
            petLengthIndex = data.Count;
            data.Add(0);
        }

        public void EndPet()
        {
            data[petLengthIndex] = data.Count - petLengthIndex - 1;
            petLengthIndex = -1;
            opacity = 1.0;
            skin = null;
        }

        /// <summary>
        /// The eyes (face sprites, or the procedural fallback's eye dots) are
        /// not faded: a vanished Watcher still shows its eyes.
        /// </summary>
        private static bool IsFace(string element)
        {
            return element.StartsWith("Face", StringComparison.Ordinal) ||
                element.StartsWith("PFace", StringComparison.Ordinal);
        }

        /// <summary>The color as ARGB, with its alpha scaled by the current pet's opacity.</summary>
        private int Argb(Color color, bool keepOpaque = false)
        {
            if (opacity >= 1.0 || keepOpaque) return color.ToArgb();
            int alpha = (int)Math.Round(color.A * opacity);
            return Color.FromArgb(alpha, color.R, color.G, color.B).ToArgb();
        }

        public double[] ToArray() { return data.ToArray(); }

        public void DrawSprite(string element, Vec2 position, double rotation, double scaleX,
            double scaleY, double anchorX, double anchorY, Color tint, DmsSpriteSide side)
        {
            // Futile allows zero-scale sprites; they draw nothing.
            if (Math.Abs(scaleX) < 0.000001 || Math.Abs(scaleY) < 0.000001) return;
            WebSpriteCatalog.Entry entry;
            WebSkin.Sprite skinned;
            string part;
            if (skin != null && skin.TryGetSprite(element, skinSlugcatId, side, out skinned, out part))
            {
                entry = skinned.Entry;
                tint = skin.ResolveTint(skinned, part, tint);
            }
            else if (!catalog.TryGet(element, out entry)) return;
            Rectangle frame = entry.Element.Frame;
            RectangleF local = entry.Element.GetLocalRectangle(anchorX, anchorY);
            data.Add(OpSprite);
            data.Add(entry.AtlasIndex);
            data.Add(frame.X);
            data.Add(frame.Y);
            data.Add(frame.Width);
            data.Add(frame.Height);
            data.Add(position.X);
            data.Add(position.Y);
            data.Add(rotation);
            data.Add(scaleX);
            data.Add(scaleY);
            data.Add(local.X);
            data.Add(local.Y);
            data.Add(Argb(tint, IsFace(element)));
        }

        public void DrawTail(SlugcatPose pose, Color color)
        {
            Vec2[] vertices = SlugcatSpriteComposer.BuildOriginalTailMeshVertices(pose);
            WebSkin.Sprite texture;
            string part;
            if (skin != null && skin.TryGetSprite("TailTexture", skinSlugcatId, DmsSpriteSide.None, out texture, out part))
            {
                Rectangle frame = texture.Entry.Element.Frame;
                data.Add(OpTexturedTail);
                data.Add(texture.Entry.AtlasIndex);
                data.Add(frame.X);
                data.Add(frame.Y);
                data.Add(frame.Width);
                data.Add(frame.Height);
                data.Add(Argb(skin.ResolveTint(texture, part, color)));
                for (int i = 0; i < vertices.Length; i++)
                {
                    data.Add(vertices[i].X);
                    data.Add(vertices[i].Y);
                }
                return;
            }
            int[,] triangles = SlugcatSpriteComposer.TailTriangles;
            int count = triangles.GetLength(0);
            data.Add(OpTriangles);
            data.Add(Argb(color));
            data.Add(count);
            for (int i = 0; i < count; i++)
            {
                for (int j = 0; j < 3; j++)
                {
                    Vec2 v = vertices[triangles[i, j]];
                    data.Add(v.X);
                    data.Add(v.Y);
                }
            }
        }

        public void FillPolygon(Color color, Vec2[] points)
        {
            data.Add(OpPolygon);
            data.Add(Argb(color));
            AddPoints(points);
        }

        public void DrawPolyline(Color color, double width, Vec2[] points)
        {
            data.Add(OpPolyline);
            data.Add(Argb(color));
            data.Add(width);
            AddPoints(points);
        }

        public void FillCircle(Vec2 center, double radius, Color color)
        {
            data.Add(OpCircle);
            data.Add(Argb(color, color.ToArgb() == eyeColor.ToArgb()));
            data.Add(center.X);
            data.Add(center.Y);
            data.Add(radius);
        }

        public void SetEmbedded(bool embedded)
        {
            data.Add(OpEmbed);
            data.Add(embedded ? 1 : 0);
        }

        private void AddPoints(Vec2[] points)
        {
            data.Add(points.Length);
            for (int i = 0; i < points.Length; i++)
            {
                data.Add(points[i].X);
                data.Add(points[i].Y);
            }
        }
    }
}
