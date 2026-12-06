using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace RainWorldDesktopPet.Core
{
    /// <summary>
    /// The desktop app's hand-edited settings file,
    /// %LOCALAPPDATA%\SlugcatInMyMonitor\config.json, loaded once at startup
    /// (restart the app after editing). Every entry is optional:
    /// <code>
    /// {
    ///   "maxSlugcats": 8,
    ///   "abilityRest": {
    ///     "default":     { "minSeconds": 20, "maxSeconds": 45 },
    ///     "saint":       { "minSeconds": 30, "maxSeconds": 60 }
    ///   }
    /// }
    /// </code>
    /// maxSlugcats: how many Slugcats can be active at once (at least 1).
    /// abilityRest: see AbilityRestConfig. A missing file is created with the
    /// current values (carrying over an older ability-rest.json); problems are
    /// reported and fall back to defaults, never fatal.
    /// </summary>
    internal static class DesktopConfig
    {
        public const int DefaultMaxSlugcats = 8;

        public static readonly string FilePath = Path.Combine(SettingsDirectory, "config.json");
        private static readonly string LegacyAbilityRestPath = Path.Combine(SettingsDirectory, "ability-rest.json");

        private static int maxSlugcats = DefaultMaxSlugcats;

        /// <summary>How many Slugcats can be active at once.</summary>
        public static int MaxSlugcats { get { return maxSlugcats; } }

        private static string SettingsDirectory
        {
            get
            {
                return Path.Combine(Environment.GetFolderPath(
                    Environment.SpecialFolder.LocalApplicationData), "SlugcatInMyMonitor");
            }
        }

        /// <param name="report">Receives a message for each problem found.</param>
        public static void Load(Action<string> report)
        {
            try
            {
                if (!File.Exists(FilePath)) CreateStarterFile(report);
                Apply(File.ReadAllText(FilePath), report);
            }
            catch (Exception exception)
            {
                report("Could not read " + FilePath + ": " + exception.Message +
                    " Using built-in settings.");
            }
        }

        /// <summary>Applies config JSON; returns the number of settings applied.</summary>
        public static int Apply(string json, Action<string> report)
        {
            Dictionary<string, object> root = new JavaScriptSerializer().DeserializeObject(json)
                as Dictionary<string, object>;
            if (root == null) throw new InvalidDataException("config.json must contain a JSON object.");
            int applied = 0;
            foreach (KeyValuePair<string, object> entry in root)
            {
                if (string.Equals(entry.Key, "maxSlugcats", StringComparison.OrdinalIgnoreCase))
                {
                    double value;
                    if (TryNumber(entry.Value, out value) && value >= 1.0 && value == Math.Floor(value) &&
                        value <= int.MaxValue)
                    {
                        maxSlugcats = (int)value;
                        applied++;
                    }
                    else report("config.json: \"maxSlugcats\" must be a whole number of at least 1.");
                }
                else if (string.Equals(entry.Key, "abilityRest", StringComparison.OrdinalIgnoreCase))
                {
                    Dictionary<string, object> section = entry.Value as Dictionary<string, object>;
                    if (section == null) report("config.json: \"abilityRest\" must be an object.");
                    else applied += ApplyAbilityRest(section, report);
                }
                else
                {
                    report("config.json: unknown setting \"" + entry.Key +
                        "\" (known: maxSlugcats, abilityRest).");
                }
            }
            return applied;
        }

        /// <summary>Back to built-in settings (tests).</summary>
        public static void Reset()
        {
            maxSlugcats = DefaultMaxSlugcats;
            AbilityRestConfig.Reset();
        }

        private static int ApplyAbilityRest(Dictionary<string, object> section, Action<string> report)
        {
            int applied = 0;
            foreach (KeyValuePair<string, object> entry in section)
            {
                Dictionary<string, object> range = entry.Value as Dictionary<string, object>;
                double minimum;
                double maximum;
                object rawMinimum = null;
                object rawMaximum = null;
                if (range == null || !range.TryGetValue("minSeconds", out rawMinimum) ||
                    !range.TryGetValue("maxSeconds", out rawMaximum) ||
                    !TryNumber(rawMinimum, out minimum) || !TryNumber(rawMaximum, out maximum))
                {
                    report("config.json: abilityRest \"" + entry.Key +
                        "\" needs { \"minSeconds\": number, \"maxSeconds\": number }.");
                    continue;
                }
                if (!AbilityRestConfig.TrySet(entry.Key, minimum, maximum))
                {
                    report("config.json: abilityRest has unknown character \"" + entry.Key +
                        "\". Use default, artificer, saint, spearmaster, ...");
                    continue;
                }
                applied++;
            }
            return applied;
        }

        // Writes config.json with the current values. Entries from an older
        // ability-rest.json are carried over, and that file is renamed to
        // ability-rest.json.old so there is only one place to edit.
        private static void CreateStarterFile(Action<string> report)
        {
            List<string> keys = new List<string> { "default", "artificer", "saint", "spearmaster" };
            Dictionary<string, double[]> rest = new Dictionary<string, double[]>(StringComparer.OrdinalIgnoreCase);
            foreach (string key in keys)
                rest[key] = new[] { AbilityRestConfig.BuiltInMinimumSeconds, AbilityRestConfig.BuiltInMaximumSeconds };

            bool migrated = false;
            if (File.Exists(LegacyAbilityRestPath))
            {
                try
                {
                    Dictionary<string, object> legacy = new JavaScriptSerializer().DeserializeObject(
                        File.ReadAllText(LegacyAbilityRestPath)) as Dictionary<string, object>;
                    if (legacy != null)
                    {
                        foreach (KeyValuePair<string, object> entry in legacy)
                        {
                            Dictionary<string, object> range = entry.Value as Dictionary<string, object>;
                            object rawMinimum = null;
                            object rawMaximum = null;
                            double minimum;
                            double maximum;
                            if (range == null || !range.TryGetValue("minSeconds", out rawMinimum) ||
                                !range.TryGetValue("maxSeconds", out rawMaximum) ||
                                !TryNumber(rawMinimum, out minimum) || !TryNumber(rawMaximum, out maximum))
                                continue;
                            if (!rest.ContainsKey(entry.Key)) keys.Add(entry.Key);
                            rest[entry.Key] = new[] { minimum, maximum };
                        }
                        migrated = true;
                    }
                }
                catch (Exception exception)
                {
                    report("Could not carry over " + LegacyAbilityRestPath + ": " + exception.Message);
                }
            }

            StringBuilder text = new StringBuilder();
            text.Append("{\r\n");
            text.Append("  \"maxSlugcats\": ").Append(DefaultMaxSlugcats.ToString(CultureInfo.InvariantCulture)).Append(",\r\n");
            text.Append("  \"abilityRest\": {\r\n");
            for (int i = 0; i < keys.Count; i++)
            {
                double[] range = rest[keys[i]];
                text.Append("    \"").Append(keys[i]).Append("\": ")
                    .Append(' ', Math.Max(0, 11 - keys[i].Length))
                    .Append("{ \"minSeconds\": ").Append(range[0].ToString(CultureInfo.InvariantCulture))
                    .Append(", \"maxSeconds\": ").Append(range[1].ToString(CultureInfo.InvariantCulture))
                    .Append(" }").Append(i < keys.Count - 1 ? ",\r\n" : "\r\n");
            }
            text.Append("  }\r\n}\r\n");

            Directory.CreateDirectory(SettingsDirectory);
            File.WriteAllText(FilePath, text.ToString(), new UTF8Encoding(false));
            if (migrated)
            {
                string old = LegacyAbilityRestPath + ".old";
                if (File.Exists(old)) File.Delete(old);
                File.Move(LegacyAbilityRestPath, old);
            }
        }

        private static bool TryNumber(object raw, out double value)
        {
            value = 0.0;
            if (raw == null || raw is string || raw is bool) return false;
            try
            {
                value = Convert.ToDouble(raw, CultureInfo.InvariantCulture);
                return !double.IsNaN(value) && !double.IsInfinity(value);
            }
            catch (Exception)
            {
                return false;
            }
        }
    }
}
