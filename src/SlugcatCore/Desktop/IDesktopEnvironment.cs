using System;
using System.Collections.Generic;
using System.Drawing;

namespace RainWorldDesktopPet.Desktop
{
    /// <summary>
    /// One rectangle the Slugcat can stand on or bump into. On Windows this is a
    /// top-level window; on the web it can be any element's bounding box. Handle
    /// only needs to be a stable unique id for the same object across refreshes.
    /// </summary>
    public sealed class DesktopWindowSnapshot
    {
        public IntPtr Handle;
        public Rectangle Bounds;
        public string Title;
        public string ClassName;
    }

    /// <summary>
    /// What DesktopCollisionWorld asks the host about: the screens (outer floors
    /// and walls) and the current bounds of a "window" (a ledge with walls).
    /// The browser host implements it with the page viewport and DOM elements;
    /// the window list itself is passed to RefreshFromSnapshots.
    /// </summary>
    public interface IDesktopEnvironment
    {
        IList<MonitorInfo> GetMonitors();
        Rectangle GetVirtualBounds();

        /// <summary>Monitor for a point when no monitor list is available.</summary>
        MonitorInfo FindNearestMonitor(Point point);

        /// <summary>Current bounds of one window, for live translation while it moves.</summary>
        bool TryGetWindowBounds(IntPtr handle, out Rectangle bounds);
    }
}
