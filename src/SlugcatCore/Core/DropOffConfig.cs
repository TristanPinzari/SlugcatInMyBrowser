using System;
using System.Collections.Generic;
using RainWorldDesktopPet.Creature;

namespace RainWorldDesktopPet.Core
{
    /// <summary>
    /// How readily a pet deliberately hops off the edge of the element it is
    /// standing on (the AI's DropDown behavior), per character:
    /// <list type="bullet">
    /// <item>MinimumSeconds/MaximumSeconds: after a hop, it waits a random time
    /// in this range before considering another (built-in 5-11 s).</item>
    /// <item>Eagerness: 1 is the built-in tendency. It multiplies how tempting a
    /// hop is against the pet's other options, and divides the confidence a pet
    /// needs before it will hop at all (0.40 at 1), so higher values also let
    /// timid pets do it. Above 1, a pet that isn't at an edge may also walk to
    /// the nearer one in order to hop off. 0 disables deliberate hops.</item>
    /// </list>
    /// The web page fills this from the "dropOff" section of config.json.
    /// Characters without an entry use "default".
    /// </summary>
    public static class DropOffConfig
    {
        public const double BuiltInMinimumSeconds = 5.0;
        public const double BuiltInMaximumSeconds = 11.0;
        public const double BuiltInEagerness = 1.0;
        /// <summary>Confidence a pet needs before hopping off, at eagerness 1.</summary>
        public const double BaseConfidenceThreshold = 0.40;
        /// <summary>How close to an edge (simulation units, facing it) a pet hops off.</summary>
        public const double EdgeReach = 24.0;
        /// <summary>
        /// Pull of walking to an edge in order to hop, per unit of eagerness
        /// above 1, relative to hopping right away.
        /// </summary>
        public const double SeekEdgeWeight = 0.5;

        private sealed class Entry
        {
            public double Minimum;
            public double Maximum;
            public double Eagerness;
        }

        private static readonly object sync = new object();
        private static readonly Entry defaults = BuiltIn();
        private static readonly Dictionary<SlugcatId, Entry> overrides = new Dictionary<SlugcatId, Entry>();

        public static void SetDefault(double minimumSeconds, double maximumSeconds, double eagerness)
        {
            lock (sync) Assign(defaults, minimumSeconds, maximumSeconds, eagerness);
        }

        public static void Set(SlugcatId id, double minimumSeconds, double maximumSeconds, double eagerness)
        {
            Entry entry = new Entry();
            Assign(entry, minimumSeconds, maximumSeconds, eagerness);
            lock (sync) overrides[id] = entry;
        }

        /// <summary>
        /// Applies one config entry by key ("default" or a character name).
        /// Returns false for an unknown key, which callers should report.
        /// </summary>
        public static bool TrySet(string key, double minimumSeconds, double maximumSeconds, double eagerness)
        {
            string trimmed = (key ?? string.Empty).Trim();
            if (string.Equals(trimmed, "default", StringComparison.OrdinalIgnoreCase))
            {
                SetDefault(minimumSeconds, maximumSeconds, eagerness);
                return true;
            }
            SlugcatId id;
            if (!SlugcatProfiles.TryParse(trimmed, out id)) return false;
            Set(id, minimumSeconds, maximumSeconds, eagerness);
            return true;
        }

        public static void Get(SlugcatId id, out double minimumSeconds, out double maximumSeconds,
            out double eagerness)
        {
            lock (sync)
            {
                Entry entry;
                if (!overrides.TryGetValue(id, out entry)) entry = defaults;
                minimumSeconds = entry.Minimum;
                maximumSeconds = entry.Maximum;
                eagerness = entry.Eagerness;
            }
        }

        public static double GetEagerness(SlugcatId id)
        {
            double minimum, maximum, eagerness;
            Get(id, out minimum, out maximum, out eagerness);
            return eagerness;
        }

        /// <summary>Back to the built-in values for every character.</summary>
        public static void Reset()
        {
            lock (sync)
            {
                overrides.Clear();
                Entry builtIn = BuiltIn();
                defaults.Minimum = builtIn.Minimum;
                defaults.Maximum = builtIn.Maximum;
                defaults.Eagerness = builtIn.Eagerness;
            }
        }

        private static Entry BuiltIn()
        {
            return new Entry
            {
                Minimum = BuiltInMinimumSeconds,
                Maximum = BuiltInMaximumSeconds,
                Eagerness = BuiltInEagerness
            };
        }

        private static void Assign(Entry entry, double minimum, double maximum, double eagerness)
        {
            if (double.IsNaN(minimum) || double.IsInfinity(minimum)) minimum = 0.0;
            if (double.IsNaN(maximum) || double.IsInfinity(maximum)) maximum = minimum;
            if (double.IsNaN(eagerness) || double.IsInfinity(eagerness)) eagerness = BuiltInEagerness;
            entry.Minimum = Math.Max(0.0, minimum);
            entry.Maximum = Math.Max(entry.Minimum, maximum);
            entry.Eagerness = Math.Max(0.0, eagerness);
        }
    }
}
