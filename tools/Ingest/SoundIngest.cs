using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.Json;
using Fmod5Sharp;
using Fmod5Sharp.FmodTypes;
using NVorbis;

namespace SlugcatIngest
{
    /// <summary>
    /// Optional sound extraction: the Slugcat sound effects the simulation emits,
    /// from Rain World's sound list (StreamingAssets/soundeffects/sounds.txt) and
    /// sound bundle (StreamingAssets/AssetBundles/loadedsoundeffects), written to
    /// &lt;out&gt;/sound/ as WAV clips plus sounds.json describing each sound
    /// (its clip variants, volume and pitch ranges, and gains). The web page
    /// only downloads these when sound is turned on.
    /// Ported from the original project's desktop audio engine (git 42a4616).
    /// </summary>
    internal static class SoundIngest
    {
        /// <summary>
        /// Every sound ID the simulation (src/SlugcatCore) can emit on the web.
        /// Left out on purpose, because they can't happen there:
        ///   Bomb_Explode: Artificer's overheat death, and overheat
        ///     consequences are off (ArtificerAbilityController.OverheatConsequences).
        ///   Spear_Stick_In_Creature, Spear_Bounce_Off_Creauture_Shell,
        ///   Spear_Damage_Creature_But_Fall_Out: spears hitting creatures
        ///     (DesktopSpear.HitCreature), and there are no creatures.
        /// Add them back here if that ever changes.
        /// </summary>
        private static readonly string[] EmittedSoundIds =
        {
            "Slugcat_Step_A", "Slugcat_Step_B", "Slugcat_Crawling_Step",
            "Slugcat_Normal_Jump", "Slugcat_Wall_Jump", "Slugcat_Flip_Jump",
            "Slugcat_Rocket_Jump", "Slugcat_Sectret_Super_Wall_Jump",
            "Slugcat_Down_On_Fours", "Slugcat_Stand_Up",
            "Slugcat_Roll_Init", "Slugcat_Roll_LOOP", "Slugcat_Roll_Finish",
            "Slugcat_Floor_Impact_Standard", "Slugcat_Floor_Impact_Stealthy",
            "Slugcat_Terrain_Impact_Light", "Slugcat_Terrain_Impact_Medium",
            "Slugcat_Terrain_Impact_Hard", "UI_Slugcat_Stunned_Init",
            // Artificer
            "Fire_Spear_Explode",
            // Spearmaster
            "Slugcat_Throw_Spear", "SM_Spear_Pull", "SM_Spear_Grab",
            "Spear_Bounce_Off_Wall", "Spear_Stick_In_Wall", "Spear_Stick_In_Ground",
            "Spear_Spinning_Through_Air_LOOP", "Spear_Thrown_Through_Air_LOOP",
            // Saint's tongue
            "Tube_Worm_Shoot_Tongue", "Tube_Worm_Tongue_Hit_Terrain",
            "Tube_Worm_Detach_Tongue_Terrain"
        };

        // Mix balance from the original desktop engine, baked into sounds.json.
        private static readonly HashSet<string> MovementSoundIds = Set(
            "Slugcat_Step_A", "Slugcat_Step_B", "Slugcat_Crawling_Step",
            "Slugcat_Normal_Jump", "Slugcat_Wall_Jump", "Slugcat_Flip_Jump",
            "Slugcat_Rocket_Jump", "Slugcat_Sectret_Super_Wall_Jump",
            "Slugcat_Down_On_Fours", "Slugcat_Stand_Up",
            "Slugcat_Roll_Init", "Slugcat_Roll_LOOP", "Slugcat_Roll_Finish",
            "Slugcat_Floor_Impact_Standard", "Slugcat_Floor_Impact_Stealthy",
            "Slugcat_Terrain_Impact_Light", "Slugcat_Terrain_Impact_Medium",
            "Slugcat_Terrain_Impact_Hard");
        private static readonly HashSet<string> LandingSoundIds = Set(
            "Slugcat_Floor_Impact_Standard", "Slugcat_Floor_Impact_Stealthy");
        private static readonly HashSet<string> TerrainImpactSoundIds = Set(
            "Slugcat_Floor_Impact_Standard", "Slugcat_Floor_Impact_Stealthy",
            "Slugcat_Terrain_Impact_Light", "Slugcat_Terrain_Impact_Medium",
            "Slugcat_Terrain_Impact_Hard");
        private static readonly HashSet<string> SpearmasterExtractionSoundIds = Set(
            "SM_Spear_Pull", "SM_Spear_Grab");
        private const double MovementOutputGain = 1.35;
        private const double LandingOutputGain = 0.35;
        private const double TerrainImpactOutputGain = 1.65;
        private const double SpearmasterExtractionOutputGain = 2.6;

        public static void Run(RainWorldInstallation installation, string output, string pushToMeowPath = null)
        {
            string soundsTxt = Path.Combine(installation.StreamingAssetsPath, "soundeffects", "sounds.txt");
            string bundlePath = Path.Combine(installation.StreamingAssetsPath, "AssetBundles", "loadedsoundeffects");
            if (!File.Exists(soundsTxt) || !File.Exists(bundlePath))
            {
                Console.WriteLine("sound: sounds.txt or the sound bundle is missing in this install, skipped.");
                return;
            }

            SoundCatalog catalog = SoundCatalog.Load(soundsTxt, Set(EmittedSoundIds));
            string soundDir = Path.Combine(output, "sound");
            if (Directory.Exists(soundDir)) Directory.Delete(soundDir, true);
            Directory.CreateDirectory(soundDir);

            using (UnityFsBundleReader bundle = new UnityFsBundleReader(bundlePath))
            {
                UnityFsNodeInfo serializedNode = bundle.FindSerializedFileNode()
                    ?? throw new InvalidDataException("The sound bundle has no serialized file.");
                Dictionary<string, UnityAudioClipInfo> clips =
                    new Dictionary<string, UnityAudioClipInfo>(StringComparer.OrdinalIgnoreCase);
                using (UnitySerializedFileReader serialized = new UnitySerializedFileReader(
                    bundle.ReadNode(serializedNode), serializedNode.Path))
                {
                    foreach (UnityAudioClipInfo clip in serialized.ReadAudioClips())
                        clips[clip.Name] = clip;
                }

                // Decode each referenced clip once (variants included) to 16-bit PCM.
                Dictionary<string, PcmClip> decoded = new Dictionary<string, PcmClip>(StringComparer.OrdinalIgnoreCase);
                int missing = 0;
                foreach (SoundDefinition sound in catalog.Definitions)
                    foreach (SoundChoice choice in sound.Choices)
                        foreach (string name in ResolveClipNames(clips, choice.Name))
                        {
                            if (decoded.ContainsKey(name)) continue;
                            PcmClip pcm = TryDecode(bundle, clips[name], out string reason);
                            if (pcm == null)
                            {
                                missing++;
                                Console.WriteLine("sound: skipped clip " + name + " (" + reason + ")");
                                continue;
                            }
                            decoded.Add(name, pcm);
                        }

                Dictionary<string, double> movementGains = MovementLoudnessGains(catalog, clips, decoded,
                    catalog.MasterVolume, catalog.VolumeExponent);

                long bytes = 0;
                foreach (PcmClip pcm in decoded.Values)
                {
                    string path = Path.Combine(soundDir, pcm.Name + ".wav");
                    File.WriteAllBytes(path, pcm.Compact().ToWav());
                    bytes += new FileInfo(path).Length;
                }
                var sounds = new SortedDictionary<string, object>(StringComparer.Ordinal);
                AddSounds(sounds, catalog, clips, decoded, movementGains);
                Console.WriteLine("sound: " + catalog.Definitions.Count + " sounds, " + decoded.Count +
                    " clips (" + (bytes / 1024) + " KiB)" + (missing > 0 ? ", " + missing + " skipped" : "") +
                    " -> " + soundDir);

                // Push To Meow's meows, if the mod is installed.
                Dictionary<string, object> meows = AddMeows(installation, soundDir, sounds, pushToMeowPath);

                WriteManifest(Path.Combine(soundDir, "sounds.json"), catalog, sounds, meows);
            }
        }

        // ---- Push To Meow --------------------------------------------------

        // Push To Meow 1.2.4's default Remix volume setting.
        private const double GlobalMeowVolume = 0.85;

        private sealed class MeowVoice
        {
            public string Short, Long, ShortPup, LongPup;
            public double Volume = 1.0;
        }

        /// <summary>
        /// Extracts the meows of the Push To Meow mod (Steam Workshop), if it is
        /// installed: its sounds.txt entries and WAV clips, plus each character's
        /// voice (the mod's defaults and its custom_meows.json). Returns the
        /// "meows" table for sounds.json (character -> sound IDs and volume),
        /// or null when the mod isn't there.
        /// </summary>
        private static Dictionary<string, object> AddMeows(RainWorldInstallation installation, string soundDir,
            SortedDictionary<string, object> sounds, string explicitRoot)
        {
            string root = explicitRoot ?? FindMod(installation, "pushtomeow");
            string soundsTxt = root == null ? null : Path.Combine(root, "modify", "soundeffects", "sounds.txt");
            string clipsDir = root == null ? null : Path.Combine(root, "soundeffects");
            if (root == null || !File.Exists(soundsTxt) || !Directory.Exists(clipsDir))
            {
                Console.WriteLine("meow: the Push To Meow mod isn't installed, skipped (subscribe to it on the " +
                    "Steam Workshop and run Ingest again for meows; the meow animation plays either way).");
                return null;
            }

            // Default voices (as in the mod), then the mod's per-character overrides.
            MeowVoice normal = new MeowVoice
            {
                Short = "SlugcatMeowNormalShort", Long = "SlugcatMeowNormal",
                ShortPup = "SlugcatMeowPupShort", LongPup = "SlugcatMeowPup"
            };
            Dictionary<string, MeowVoice> voices = new Dictionary<string, MeowVoice>(StringComparer.OrdinalIgnoreCase)
            {
                ["default"] = normal,
                ["Rivulet"] = new MeowVoice { Short = "SlugcatMeowRivuletAShort", Long = "SlugcatMeowRivuletA", Volume = 0.8 }
            };
            string custom = Path.Combine(root, "pushtomeow", "custom_meows.json");
            if (File.Exists(custom))
            {
                using (JsonDocument document = JsonDocument.Parse(File.ReadAllText(custom)))
                {
                    if (document.RootElement.TryGetProperty("custom_meows", out JsonElement list) &&
                        list.ValueKind == JsonValueKind.Array)
                        foreach (JsonElement entry in list.EnumerateArray())
                        {
                            string id = Text(entry, "slugcat_id");
                            if (string.IsNullOrWhiteSpace(id)) continue;
                            voices[id] = new MeowVoice
                            {
                                Short = Text(entry, "short_meow_soundid"),
                                Long = Text(entry, "long_meow_soundid"),
                                ShortPup = Text(entry, "short_meow_pup_soundid"),
                                LongPup = Text(entry, "long_meow_pup_soundid"),
                                Volume = entry.TryGetProperty("volume_multiplier", out JsonElement v) &&
                                    v.ValueKind == JsonValueKind.Number ? v.GetDouble() : 1.0
                            };
                        }
                }
            }

            HashSet<string> ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (MeowVoice voice in voices.Values)
                foreach (string id in new[] { voice.Short, voice.Long, voice.ShortPup, voice.LongPup })
                    if (!string.IsNullOrWhiteSpace(id)) ids.Add(id);
            SoundCatalog catalog = SoundCatalog.Load(soundsTxt, ids);

            // The mod's clips are loose WAV files, matched by file name.
            Dictionary<string, string> files = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (string file in Directory.EnumerateFiles(clipsDir, "*.wav", SearchOption.AllDirectories))
                files[Path.GetFileNameWithoutExtension(file)] = file;
            Dictionary<string, PcmClip> decoded = new Dictionary<string, PcmClip>(StringComparer.OrdinalIgnoreCase);
            long bytes = 0;
            foreach (SoundDefinition sound in catalog.Definitions)
                foreach (SoundChoice choice in sound.Choices)
                    foreach (string name in ResolveClipNames(files, choice.Name))
                    {
                        if (decoded.ContainsKey(name)) continue;
                        PcmClip pcm = ReadWav(files[name]);
                        if (pcm == null)
                        {
                            Console.WriteLine("meow: skipped " + name + ".wav (not 16-bit PCM or float WAV)");
                            continue;
                        }
                        decoded.Add(name, pcm);
                        string path = Path.Combine(soundDir, pcm.Name + ".wav");
                        File.WriteAllBytes(path, pcm.Compact().ToWav());
                        bytes += new FileInfo(path).Length;
                    }
            AddSounds(sounds, catalog, decoded, decoded, null);

            Dictionary<string, object> table = new Dictionary<string, object>(StringComparer.Ordinal);
            foreach (KeyValuePair<string, MeowVoice> pair in voices)
                table[pair.Key] = new
                {
                    shortMeow = pair.Value.Short,
                    longMeow = pair.Value.Long,
                    shortPup = pair.Value.ShortPup,
                    longPup = pair.Value.LongPup,
                    volume = Round(GlobalMeowVolume * pair.Value.Volume)
                };
            Console.WriteLine("meow: Push To Meow found at " + root + ": " + catalog.Definitions.Count +
                " meow sounds, " + decoded.Count + " clips (" + (bytes / 1024) + " KiB)");
            return table;
        }

        private static string Text(JsonElement entry, string name)
        {
            return entry.TryGetProperty(name, out JsonElement value) && value.ValueKind == JsonValueKind.String
                ? value.GetString() : null;
        }

        /// <summary>
        /// A mod's folder by its modinfo.json id: the game's local mods folder
        /// first, then the Steam Workshop download folder (app 312520).
        /// </summary>
        private static string FindMod(RainWorldInstallation installation, string modId)
        {
            List<string> parents = new List<string> { Path.Combine(installation.StreamingAssetsPath, "mods") };
            DirectoryInfo steamapps = Directory.GetParent(installation.RootPath)?.Parent;
            if (steamapps != null) parents.Add(Path.Combine(steamapps.FullName, "workshop", "content", "312520"));
            foreach (string parent in parents)
            {
                if (!Directory.Exists(parent)) continue;
                foreach (string dir in Directory.EnumerateDirectories(parent))
                {
                    string info = Path.Combine(dir, "modinfo.json");
                    if (!File.Exists(info)) continue;
                    try
                    {
                        using (JsonDocument document = JsonDocument.Parse(File.ReadAllText(info)))
                            if (string.Equals(Text(document.RootElement, "id"), modId, StringComparison.OrdinalIgnoreCase))
                                return dir;
                    }
                    catch (JsonException)
                    {
                        // Not every mod's modinfo.json is valid JSON; skip it.
                    }
                }
            }
            return null;
        }

        /// <summary>A 16-bit PCM (or 32-bit float) WAV file as a clip, or null.</summary>
        private static PcmClip ReadWav(string path)
        {
            byte[] data = File.ReadAllBytes(path);
            if (data.Length < 12 || data[0] != 'R' || data[1] != 'I' || data[2] != 'F' || data[3] != 'F') return null;
            int channels = 0, rate = 0, bits = 0, format = 0;
            for (int offset = 12; offset + 8 <= data.Length;)
            {
                string chunk = System.Text.Encoding.ASCII.GetString(data, offset, 4);
                int size = BitConverter.ToInt32(data, offset + 4);
                int content = offset + 8;
                if (size < 0 || content + size > data.Length) size = data.Length - content;
                if (chunk == "fmt " && size >= 16)
                {
                    format = BitConverter.ToUInt16(data, content);
                    channels = BitConverter.ToUInt16(data, content + 2);
                    rate = BitConverter.ToInt32(data, content + 4);
                    bits = BitConverter.ToUInt16(data, content + 14);
                }
                else if (chunk == "data" && channels > 0)
                {
                    string name = Path.GetFileNameWithoutExtension(path);
                    if (format == 1 && bits == 16)
                    {
                        byte[] pcm = new byte[size - size % (2 * channels)];
                        Array.Copy(data, content, pcm, 0, pcm.Length);
                        return new PcmClip(name, pcm, channels, rate);
                    }
                    if (format == 3 && bits == 32)
                    {
                        byte[] pcm = new byte[size / 4 * 2];
                        for (int i = 0; i < size / 4; i++)
                        {
                            float v = Math.Max(-1f, Math.Min(1f, BitConverter.ToSingle(data, content + i * 4)));
                            short s = (short)Math.Round(v < 0 ? v * 32768.0 : v * 32767.0);
                            pcm[i * 2] = (byte)(s & 0xff);
                            pcm[i * 2 + 1] = (byte)((s >> 8) & 0xff);
                        }
                        return new PcmClip(name, pcm, channels, rate);
                    }
                    return null;
                }
                offset = content + size + (size & 1);
            }
            return null;
        }

        /// <summary>
        /// A sound list entry names a clip exactly ("Foo") or a group of variants
        /// ("Foo_1", "Foo_2", ...), one of which is picked at random.
        /// </summary>
        private static List<string> ResolveClipNames<T>(Dictionary<string, T> clips, string requested)
        {
            string exact = clips.Keys.FirstOrDefault(name => string.Equals(name, requested, StringComparison.OrdinalIgnoreCase));
            if (exact != null) return new List<string> { exact };
            string prefix = requested + "_";
            return clips.Keys
                .Where(name => name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) &&
                    name.Length > prefix.Length && name.Substring(prefix.Length).All(char.IsDigit))
                .OrderBy(name => name, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }

        private static PcmClip TryDecode(UnityFsBundleReader bundle, UnityAudioClipInfo info, out string reason)
        {
            reason = null;
            UnityFsNodeInfo resource = bundle.FindResourceNode(info.ResourceSource);
            if (resource == null) { reason = "resource node missing"; return null; }
            byte[] fsb = bundle.ReadNodeRange(resource, (long)info.ResourceOffset, (int)info.ResourceSize);
            if (fsb.Length < 60 || fsb[0] != 'F' || fsb[1] != 'S' || fsb[2] != 'B' || fsb[3] != '5')
            {
                reason = "not FSB5";
                return null;
            }
            int sampleCount = BitConverter.ToInt32(fsb, 8);
            int sampleHeadersSize = BitConverter.ToInt32(fsb, 12);
            int nameTableSize = BitConverter.ToInt32(fsb, 16);
            int dataSize = BitConverter.ToInt32(fsb, 20);
            int codec = BitConverter.ToInt32(fsb, 24) & 0x0f;
            if (sampleCount != 1) { reason = "FSB5 subsound count " + sampleCount; return null; }

            if (codec == 15) return DecodeVorbis(info, fsb, out reason);
            if (codec != 2 || info.BitsPerSample != 16) { reason = "unsupported FSB5 codec " + codec; return null; }

            // Plain 16-bit PCM.
            long dataOffset = 60L + sampleHeadersSize + nameTableSize;
            if (dataSize <= 0 || dataOffset + dataSize > fsb.Length) { reason = "invalid FSB5 PCM range"; return null; }
            int expected = (int)Math.Round(info.LengthSeconds * info.Frequency) * info.Channels * 2;
            int length = expected > 0 && expected <= dataSize ? expected : dataSize;
            length -= length % Math.Max(2, info.Channels * 2);
            if (length <= 0) { reason = "empty PCM"; return null; }
            byte[] data = new byte[length];
            Array.Copy(fsb, dataOffset, data, 0, length);
            return new PcmClip(info.Name, data, info.Channels, info.Frequency);
        }

        private static PcmClip DecodeVorbis(UnityAudioClipInfo info, byte[] fsb, out string reason)
        {
            reason = null;
            FmodSoundBank bank = FsbLoader.LoadFsbFromByteArray(fsb);
            if (bank?.Samples == null || bank.Samples.Count != 1) { reason = "FSB5 Vorbis subsound count"; return null; }
            if (!bank.Samples[0].RebuildAsStandardFileFormat(out byte[] ogg, out string extension) || ogg == null ||
                !string.Equals(extension, "ogg", StringComparison.OrdinalIgnoreCase))
            {
                reason = "FSB5 Vorbis reconstruction failed";
                return null;
            }
            using (VorbisReader reader = new VorbisReader(new MemoryStream(ogg, false), true))
            using (MemoryStream pcm = new MemoryStream())
            {
                float[] samples = new float[4096 * Math.Max(1, reader.Channels)];
                int read;
                while ((read = reader.ReadSamples(samples, 0, samples.Length)) > 0)
                {
                    for (int i = 0; i < read; i++)
                    {
                        double value = Math.Max(-1.0, Math.Min(1.0, samples[i]));
                        short sample = (short)Math.Round(value < 0.0 ? value * 32768.0 : value * 32767.0);
                        pcm.WriteByte((byte)(sample & 0xff));
                        pcm.WriteByte((byte)((sample >> 8) & 0xff));
                    }
                }
                if (pcm.Length == 0) { reason = "empty Vorbis"; return null; }
                return new PcmClip(info.Name, pcm.ToArray(), reader.Channels, reader.SampleRate);
            }
        }

        /// <summary>
        /// The original engine evened out movement sounds (steps, jumps, landings)
        /// so no variant is much louder than the rest: each clip gets a gain toward
        /// the geometric mean of their rendered loudness, clamped to 0.25..4.
        /// </summary>
        private static Dictionary<string, double> MovementLoudnessGains(SoundCatalog catalog,
            Dictionary<string, UnityAudioClipInfo> clips, Dictionary<string, PcmClip> decoded,
            double masterVolume, double volumeExponent)
        {
            Dictionary<string, double> measured = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            double logSum = 0.0;
            foreach (SoundDefinition sound in catalog.Definitions)
            {
                if (!MovementSoundIds.Contains(sound.Id)) continue;
                double trigger = (sound.MinVolume + sound.MaxVolume) * 0.5;
                foreach (SoundChoice choice in sound.Choices)
                {
                    double clipVolume = (choice.MinVolume + choice.MaxVolume) * 0.5;
                    double nominal = Math.Min(1.0, Math.Pow(Math.Max(0.0, trigger * clipVolume),
                        Math.Max(0.01, volumeExponent)) * Math.Min(1.0, masterVolume)) * MovementOutputGain;
                    foreach (string name in ResolveClipNames(clips, choice.Name))
                    {
                        if (!decoded.TryGetValue(name, out PcmClip pcm)) continue;
                        double rendered = pcm.Rms() * Math.Min(1.0, nominal);
                        string key = Key(sound.Id, name);
                        if (rendered <= 0.0001 || measured.ContainsKey(key)) continue;
                        measured.Add(key, rendered);
                        logSum += Math.Log(rendered);
                    }
                }
            }
            Dictionary<string, double> gains = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            if (measured.Count == 0) return gains;
            double reference = Math.Exp(logSum / measured.Count);
            foreach (KeyValuePair<string, double> pair in measured)
                gains[pair.Key] = Math.Max(0.25, Math.Min(4.0, reference / pair.Value));
            return gains;
        }

        private static double OutputGain(string id)
        {
            double gain = MovementSoundIds.Contains(id) ? MovementOutputGain : 1.0;
            if (LandingSoundIds.Contains(id)) gain *= LandingOutputGain;
            else if (TerrainImpactSoundIds.Contains(id)) gain *= TerrainImpactOutputGain;
            else if (SpearmasterExtractionSoundIds.Contains(id)) gain *= SpearmasterExtractionOutputGain;
            return gain;
        }

        /// <summary>Adds a catalog's sounds (only clips that were decoded) to the manifest's "sounds".</summary>
        private static void AddSounds<T>(SortedDictionary<string, object> sounds, SoundCatalog catalog,
            Dictionary<string, T> clips, Dictionary<string, PcmClip> decoded,
            Dictionary<string, double> movementGains)
        {
            movementGains ??= new Dictionary<string, double>();
            foreach (SoundDefinition sound in catalog.Definitions)
            {
                var choices = new List<object>();
                foreach (SoundChoice choice in sound.Choices)
                {
                    var files = ResolveClipNames(clips, choice.Name)
                        .Where(decoded.ContainsKey)
                        .Select(name => new
                        {
                            file = decoded[name].Name + ".wav",
                            gain = Round(movementGains.TryGetValue(Key(sound.Id, name), out double g) ? g : 1.0)
                        })
                        .ToList();
                    if (files.Count == 0) continue;
                    choices.Add(new
                    {
                        volume = new[] { Round(choice.MinVolume), Round(choice.MaxVolume) },
                        pitch = new[] { Round(choice.MinPitch), Round(choice.MaxPitch) },
                        files
                    });
                }
                if (choices.Count == 0) continue;
                sounds[sound.Id] = new
                {
                    playAll = sound.PlayAll,
                    volume = new[] { Round(sound.MinVolume), Round(sound.MaxVolume) },
                    pitch = new[] { Round(sound.MinPitch), Round(sound.MaxPitch) },
                    silentChance = Round(sound.SilentChance),
                    rangeFactor = Round(sound.RangeFactor),
                    gain = Round(OutputGain(sound.Id)),
                    choices
                };
            }
        }

        private static void WriteManifest(string path, SoundCatalog catalog,
            SortedDictionary<string, object> sounds, Dictionary<string, object> meows)
        {
            var manifest = new
            {
                // Rain World's global sound settings (sounds.txt "Volume" / "Volume exponent").
                masterVolume = Round(catalog.MasterVolume),
                volumeExponent = Round(catalog.VolumeExponent),
                sounds,
                // Push To Meow voices per character (game names; "default" for the rest), if extracted.
                meows
            };
            File.WriteAllText(path, JsonSerializer.Serialize(manifest, new JsonSerializerOptions { WriteIndented = true }));
        }

        private static string Key(string soundId, string clip) { return soundId + "\n" + clip; }
        private static double Round(double value) { return Math.Round(value, 4); }
        private static HashSet<string> Set(params string[] values)
        {
            return new HashSet<string>(values, StringComparer.OrdinalIgnoreCase);
        }

        private sealed class PcmClip
        {
            public PcmClip(string name, byte[] data, int channels, int sampleRate)
            {
                Name = name;
                Data = data;
                Channels = channels;
                SampleRate = sampleRate;
            }

            public readonly string Name;
            public readonly byte[] Data; // 16-bit little-endian, interleaved
            public readonly int Channels;
            public readonly int SampleRate;

            /// <summary>
            /// A smaller copy for the web: mono (the page pans each sound itself),
            /// trailing silence trimmed, and 44.1/48 kHz halved to 22.05/24 kHz,
            /// which these short effects survive well. Roughly 4x smaller.
            /// </summary>
            public PcmClip Compact()
            {
                int frames = Data.Length / (2 * Channels);
                double[] mono = new double[frames];
                for (int f = 0; f < frames; f++)
                {
                    double sum = 0.0;
                    for (int c = 0; c < Channels; c++)
                    {
                        int i = (f * Channels + c) * 2;
                        sum += (short)(Data[i] | (Data[i + 1] << 8));
                    }
                    mono[f] = sum / Channels;
                }

                // Trim trailing silence (below about -60 dB), keeping a 10 ms tail.
                int end = frames;
                while (end > 0 && Math.Abs(mono[end - 1]) < 32.0) end--;
                end = Math.Min(frames, end + SampleRate / 100);

                bool halve = SampleRate >= 44100;
                int rate = halve ? SampleRate / 2 : SampleRate;
                int outFrames = halve ? end / 2 : end;
                byte[] data = new byte[Math.Max(1, outFrames) * 2];
                for (int o = 0; o < outFrames; o++)
                {
                    // Averaging each pair of samples is a simple low-pass for the 2:1 step.
                    double v = halve ? (mono[o * 2] + mono[o * 2 + 1]) * 0.5 : mono[o];
                    short s = (short)Math.Max(short.MinValue, Math.Min(short.MaxValue, Math.Round(v)));
                    data[o * 2] = (byte)(s & 0xff);
                    data[o * 2 + 1] = (byte)((s >> 8) & 0xff);
                }
                return new PcmClip(Name, data, 1, rate);
            }

            public double Rms()
            {
                double sum = 0.0;
                int count = 0;
                for (int i = 0; i + 1 < Data.Length; i += 2)
                {
                    double v = (short)(Data[i] | (Data[i + 1] << 8)) / 32768.0;
                    sum += v * v;
                    count++;
                }
                return count == 0 ? 0.0 : Math.Sqrt(sum / count);
            }

            public byte[] ToWav()
            {
                using (MemoryStream buffer = new MemoryStream(44 + Data.Length))
                using (BinaryWriter w = new BinaryWriter(buffer))
                {
                    w.Write("RIFF".ToCharArray());
                    w.Write(36 + Data.Length);
                    w.Write("WAVE".ToCharArray());
                    w.Write("fmt ".ToCharArray());
                    w.Write(16);
                    w.Write((short)1); // PCM
                    w.Write((short)Channels);
                    w.Write(SampleRate);
                    w.Write(SampleRate * Channels * 2);
                    w.Write((short)(Channels * 2));
                    w.Write((short)16);
                    w.Write("data".ToCharArray());
                    w.Write(Data.Length);
                    w.Write(Data);
                    w.Flush();
                    return buffer.ToArray();
                }
            }
        }

        private sealed class SoundChoice
        {
            public string Name;
            public double MinVolume = 1.0, MaxVolume = 1.0, MinPitch = 1.0, MaxPitch = 1.0;
        }

        private sealed class SoundDefinition
        {
            public string Id;
            public bool PlayAll;
            public double MinVolume = 1.0, MaxVolume = 1.0, MinPitch = 1.0, MaxPitch = 1.0;
            public double RangeFactor = 1.0, SilentChance;
            public readonly List<SoundChoice> Choices = new List<SoundChoice>();
        }

        /// <summary>
        /// Rain World's sounds.txt: "Id/param=value/...: clip/param=value, clip2, ..."
        /// plus global "Volume:" and "Volume exponent:" lines; "//" starts a comment.
        /// </summary>
        private sealed class SoundCatalog
        {
            public double MasterVolume = 1.0;
            public double VolumeExponent = 1.0;
            private readonly Dictionary<string, SoundDefinition> definitions =
                new Dictionary<string, SoundDefinition>(StringComparer.OrdinalIgnoreCase);

            public List<SoundDefinition> Definitions { get { return definitions.Values.ToList(); } }

            public static SoundCatalog Load(string path, HashSet<string> permitted)
            {
                SoundCatalog catalog = new SoundCatalog();
                foreach (string line in File.ReadAllLines(path)) catalog.ParseLine(line, permitted);
                return catalog;
            }

            private void ParseLine(string line, HashSet<string> permitted)
            {
                int comment = line.IndexOf("//", StringComparison.Ordinal);
                if (comment >= 0) line = line.Substring(0, comment);
                int colon = line.IndexOf(':');
                if (colon <= 0) return;
                string left = line.Substring(0, colon).Trim();
                string right = line.Substring(colon + 1).Trim();
                if (left.Equals("Volume", StringComparison.OrdinalIgnoreCase))
                {
                    if (TryDouble(right, out double v)) MasterVolume = v;
                    return;
                }
                if (left.Equals("Volume exponent", StringComparison.OrdinalIgnoreCase))
                {
                    if (TryDouble(right, out double v)) VolumeExponent = v;
                    return;
                }
                if (left.StartsWith("[ADD]", StringComparison.OrdinalIgnoreCase)) left = left.Substring(5).TrimStart();
                if (right.Length == 0) return;

                string[] leftParts = left.Split('/');
                string id = leftParts[0].Trim();
                if (id.Length == 0 || !permitted.Contains(id)) return;
                SoundDefinition definition = new SoundDefinition { Id = id };
                foreach (string entry in right.Split(','))
                {
                    SoundChoice current = null;
                    foreach (string raw in entry.Split('/'))
                    {
                        string field = raw.Trim();
                        if (field.Length == 0) continue;
                        int equals = field.IndexOf('=');
                        if (equals < 0)
                        {
                            current = new SoundChoice { Name = field };
                            definition.Choices.Add(current);
                        }
                        else if (current != null && TryDouble(field.Substring(equals + 1).Trim(), out double value))
                        {
                            string key = field.Substring(0, equals).Trim().ToLowerInvariant();
                            if (key == "vol") current.MinVolume = current.MaxVolume = value;
                            else if (key == "minvol") current.MinVolume = value;
                            else if (key == "maxvol") current.MaxVolume = value;
                            else if (key == "pitch") current.MinPitch = current.MaxPitch = value;
                            else if (key == "minpitch") current.MinPitch = value;
                            else if (key == "maxpitch") current.MaxPitch = value;
                        }
                    }
                }
                if (definition.Choices.Count == 0) return;
                for (int i = 1; i < leftParts.Length; i++)
                {
                    string field = leftParts[i].Trim();
                    if (field.Equals("PLAYALL", StringComparison.OrdinalIgnoreCase)) { definition.PlayAll = true; continue; }
                    int equals = field.IndexOf('=');
                    if (equals <= 0 || !TryDouble(field.Substring(equals + 1).Trim(), out double value)) continue;
                    string key = field.Substring(0, equals).Trim().ToLowerInvariant();
                    if (key == "vol") definition.MinVolume = definition.MaxVolume = value;
                    else if (key == "minvol") definition.MinVolume = value;
                    else if (key == "maxvol") definition.MaxVolume = value;
                    else if (key == "pitch") definition.MinPitch = definition.MaxPitch = value;
                    else if (key == "minpitch") definition.MinPitch = value;
                    else if (key == "maxpitch") definition.MaxPitch = value;
                    else if (key == "rangefac") definition.RangeFactor = value;
                    else if (key == "silentchance") definition.SilentChance = value;
                }
                definitions[id] = definition;
            }

            private static bool TryDouble(string text, out double value)
            {
                return double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value);
            }
        }
    }
}
