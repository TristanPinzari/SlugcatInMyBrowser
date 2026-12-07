using System;
using System.Collections.Generic;
using System.Drawing;
using RainWorldDesktopPet.Desktop;

namespace SlugcatWasm
{
    /// <summary>
    /// The page as a "desktop", in page (document) CSS pixels, which play the
    /// role of desktop pixels. Every registered DOM element is a "window" whose
    /// top is a ledge and whose sides are walls; since page coordinates do not
    /// change on scroll, that terrain stays still while the page scrolls.
    /// The one "monitor" spans from the page top down to the bottom of the
    /// visible area: its bottom edge (the viewport bottom) is the floor, which
    /// follows the scroll, and its sides are the viewport's sides.
    /// </summary>
    internal sealed class WebEnvironment : IDesktopEnvironment
    {
        private readonly List<DesktopWindowSnapshot> elements = new List<DesktopWindowSnapshot>();
        private readonly Dictionary<long, Rectangle> bounds = new Dictionary<long, Rectangle>();
        private MonitorInfo viewport;

        public WebEnvironment(int width, int height)
        {
            SetView(0.0, 0.0, width, height);
        }

        /// <summary>The floor (viewport bottom) in page pixels.</summary>
        public int FloorY { get { return viewport.FloorY; } }

        /// <param name="scrollX">Page x of the viewport's left edge.</param>
        /// <param name="scrollY">Page y of the viewport's top edge.</param>
        /// <returns>True if the monitor (and so the floor or walls) changed.</returns>
        public bool SetView(double scrollX, double scrollY, int width, int height)
        {
            width = Math.Max(1, width);
            height = Math.Max(1, height);
            int left = (int)Math.Round(scrollX);
            int bottom = (int)Math.Round(scrollY) + height;
            Rectangle next = Rectangle.FromLTRB(left, Math.Min(0, bottom - height),
                left + width, bottom);
            if (viewport != null && viewport.Bounds == next) return false;
            // WorkArea == Bounds: no taskbar, so the floor is the monitor bottom.
            // A fixed terrain ID: the bounds change on every scroll, and a
            // bounds-derived ID would make spears stuck in the viewport's edges
            // (and Slugcats standing on its floor) lose their surface each time.
            viewport = new MonitorInfo("viewport", next, next, true, ViewportTerrainId);
            return true;
        }

        /// <summary>Terrain ID of the viewport's floor and edges (monitor IDs are negative).</summary>
        private const long ViewportTerrainId = -10001;

        /// <summary>
        /// Replaces the element list. Order is front-to-back, like EnumWindows.
        /// Returns which ids only moved (same size), and whether anything was
        /// added, removed or resized, which needs a full collision refresh.
        /// </summary>
        public bool Update(int[] data, List<long> movedIds)
        {
            movedIds.Clear();
            bool structural = data.Length / 5 != elements.Count;
            HashSet<long> seen = new HashSet<long>();
            elements.Clear();
            for (int i = 0; i + 4 < data.Length; i += 5)
            {
                long id = data[i];
                Rectangle rect = new Rectangle(data[i + 1], data[i + 2],
                    Math.Max(1, data[i + 3]), Math.Max(1, data[i + 4]));
                seen.Add(id);
                Rectangle previous;
                if (!bounds.TryGetValue(id, out previous)) structural = true;
                else if (previous.Size != rect.Size) structural = true;
                else if (previous.Location != rect.Location) movedIds.Add(id);
                bounds[id] = rect;
                elements.Add(new DesktopWindowSnapshot
                {
                    Handle = new IntPtr(id),
                    Bounds = rect,
                    Title = "element " + id,
                    ClassName = "dom"
                });
            }
            List<long> removed = null;
            foreach (long id in bounds.Keys)
                if (!seen.Contains(id)) (removed ?? (removed = new List<long>())).Add(id);
            if (removed != null)
            {
                structural = true;
                foreach (long id in removed) bounds.Remove(id);
            }
            return structural;
        }

        public IList<DesktopWindowSnapshot> Snapshot()
        {
            return elements.ToArray();
        }

        // IDesktopEnvironment
        public IList<MonitorInfo> GetMonitors() { return new[] { viewport }; }
        public Rectangle GetVirtualBounds() { return viewport.Bounds; }
        public MonitorInfo FindNearestMonitor(Point point) { return viewport; }

        public bool TryGetWindowBounds(IntPtr handle, out Rectangle result)
        {
            return bounds.TryGetValue(handle.ToInt64(), out result);
        }
    }
}
