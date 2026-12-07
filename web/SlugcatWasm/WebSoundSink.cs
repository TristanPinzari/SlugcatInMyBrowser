using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using RainWorldDesktopPet.Audio;
using RainWorldDesktopPet.Core;

namespace SlugcatWasm
{
    /// <summary>
    /// Collects the simulation's sound events for the page to play (see
    /// web/site/src/slugcat/sound.ts). Only attached to the Slugcats while sound
    /// is on; otherwise they have no sink and emitting a sound is a no-op.
    ///
    /// Take() returns one line per event, fields separated by '|':
    ///   P|soundId|x|y|volume|pitch   play once (x, y in viewport CSS px)
    ///   L|soundId|x|y|volume|pitch|loopKey   start a loop
    ///   S|loopKey                    stop a loop
    ///   X|sourceId                   stop everything from one Slugcat
    /// Loop keys are prefixed with the Slugcat's source id, so they are unique.
    /// </summary>
    internal sealed class WebSoundSink : ISoundEventSink
    {
        private readonly List<string> pending = new List<string>();
        private readonly Dictionary<string, long> lastPlayed = new Dictionary<string, long>(StringComparer.Ordinal);
        private readonly StringBuilder builder = new StringBuilder();
        private const int MaximumPending = 256;

        public string Status { get { return "web"; } }

        /// <summary>Page position of the viewport's top-left, for converting positions.</summary>
        public Vec2 ViewOrigin;

        public void Play(SoundEvent sound)
        {
            if (sound == null || pending.Count >= MaximumPending) return;
            // Per-Slugcat cooldown, as in the original engine: the same sound
            // from the same Slugcat is not repeated within CooldownTicks.
            string key = sound.SourceId + "\n" + sound.Id;
            long previous;
            if (lastPlayed.TryGetValue(key, out previous) &&
                sound.SimulationTick - previous < sound.CooldownTicks) return;
            lastPlayed[key] = sound.SimulationTick;
            pending.Add(Format("P", sound, null));
        }

        public void StartLoop(SoundEvent sound, string loopKey)
        {
            if (sound == null || string.IsNullOrEmpty(loopKey) || pending.Count >= MaximumPending) return;
            pending.Add(Format("L", sound, sound.SourceId + ":" + loopKey));
        }

        public void StopLoop(string sourceId, string loopKey)
        {
            if (string.IsNullOrEmpty(loopKey)) return;
            pending.Add("S|" + sourceId + ":" + loopKey);
        }

        public void StopSource(string sourceId)
        {
            pending.Add("X|" + sourceId);
        }

        /// <summary>The events since the last call, as text (empty if none).</summary>
        public string Take()
        {
            if (pending.Count == 0) return string.Empty;
            string result = string.Join("\n", pending);
            pending.Clear();
            return result;
        }

        private string Format(string kind, SoundEvent sound, string loopKey)
        {
            Vec2 page = DesktopWorldTransform.ToDesktop(sound.Position);
            builder.Clear();
            builder.Append(kind).Append('|').Append(sound.Id).Append('|')
                .Append(Number(page.X - ViewOrigin.X)).Append('|')
                .Append(Number(page.Y - ViewOrigin.Y)).Append('|')
                .Append(Number(sound.Volume)).Append('|')
                .Append(Number(sound.Pitch));
            if (loopKey != null) builder.Append('|').Append(loopKey);
            return builder.ToString();
        }

        private static string Number(double value)
        {
            return Math.Round(value, 3).ToString(CultureInfo.InvariantCulture);
        }
    }
}
