using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;
using RainWorldDesktopPet.Core;
using RainWorldDesktopPet.Creature;
using RainWorldDesktopPet.Desktop;
using RainWorldDesktopPet.Graphics;
using RainWorldDesktopPet.Physics;
using RainWorldDesktopPet.RainWorld;

namespace SlugcatWasm
{
    /// <summary>
    /// JavaScript API (exports.SlugcatWasm.SlugcatWeb.*). The simulation lives
    /// in page (document) CSS pixels, so terrain stays put while the page
    /// scrolls; SetViewport tells it which part of the page is visible.
    /// SetElements takes page pixels; pointer, spawn and draw positions are
    /// viewport pixels (converted with the last SetViewport).
    /// The page calls, in order:
    ///   RegisterAtlas(bytes) for each .simmatlas file (optional; without them
    ///     the Slugcat is drawn procedurally),
    ///   Initialize(width, height), SetViewport, AddPet(...),
    ///   then every animation frame: SetElements, SetViewport, SetPointer, Frame.
    /// </summary>
    [SupportedOSPlatform("browser")]
    public static partial class SlugcatWeb
    {
        private static readonly WebSpriteCatalog catalog = new WebSpriteCatalog();
        /// <summary>"maxSlugcats" from public/config.json (default 8).</summary>
        private static int maximumPets = 8;

        /// <summary>How many Slugcats can be active at once (at least 1).</summary>
        [JSExport]
        public static void SetMaxPets(int maximum)
        {
            maximumPets = Math.Max(1, maximum);
        }

        // Dress My Slugcat skins the page loaded (by id), and each Slugcat's look
        // (which parts it draws from which skin, part colors, tail shape).
        private static readonly Dictionary<string, WebSkin> skins =
            new Dictionary<string, WebSkin>(StringComparer.OrdinalIgnoreCase);
        private static readonly Dictionary<PetSimulation, WebLook> petLooks = new Dictionary<PetSimulation, WebLook>();

        // Draw/update order (oldest first) plus stable ids for the page.
        private static readonly List<PetSimulation> pets = new List<PetSimulation>();
        private static readonly Dictionary<int, PetSimulation> petsById = new Dictionary<int, PetSimulation>();
        private static int nextPetId = 1;
        private static int spawnCount;
        private static readonly PetCollisionGroup petCollisions = new PetCollisionGroup();
        private static readonly Dictionary<SlugcatId, bool> profileAvailable = new Dictionary<SlugcatId, bool>();
        private static readonly List<long> movedIds = new List<long>();
        private static WebEnvironment environment;
        private static DesktopCollisionWorld world;
        private static DrawCommandBuffer draw;
        private static PetSimulation grabbed;
        private static bool needsFullRefresh;
        private static double refreshAccumulator;
        /// <summary>Page position of the viewport's top-left corner (CSS px).</summary>
        private static Vec2 viewOrigin;
        /// <summary>Floor (viewport bottom) in simulation units, as last applied to the pets.</summary>
        private static double floorY;
        /// <summary>How far above the floor a body still counts as standing on it (simulation units).</summary>
        private const double FloorRiderTolerance = 2.0;
        /// <summary>Queues sound events for the page; attached to the pets only while sound is on.</summary>
        private static readonly WebSoundSink sounds = new WebSoundSink();
        private static bool soundEnabled;
        private static Vec2 pointer;
        private static bool pointerLeft;
        private static bool pointerRight;
        private static bool pointerPressedSinceFrame;

        /// <summary>Parses one .simmatlas file. Returns [atlasIndex, pngOffset, pngLength]
        /// so the page can decode the embedded PNG for that atlas index.</summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Array<JSType.Number>>]
        public static int[] RegisterAtlas([JSMarshalAs<JSType.Array<JSType.Number>>] byte[] file, string name)
        {
            SimmAtlasFile parsed = SimmAtlasFile.Read(file, name);
            int index = catalog.Add(parsed);
            profileAvailable.Clear();
            return new[] { index, parsed.PngOffset, parsed.PngLength };
        }

        [JSExport]
        public static void Initialize(int width, int height)
        {
            environment = new WebEnvironment(width, height);
            world = new DesktopCollisionWorld(environment);
            world.RefreshFromSnapshots(environment.Snapshot(), environment.GetMonitors());
            draw = new DrawCommandBuffer(catalog);
            viewOrigin = Vec2.Zero;
            floorY = DesktopWorldTransform.ToSimulationLength(environment.FloorY);
            pets.Clear();
            petsById.Clear();
            petLooks.Clear();
            petCollisions.Clear();
            spawnCount = 0;
            grabbed = null;
        }

        /// <summary>
        /// The visible part of the page: scroll position (window.scrollX/Y) and
        /// viewport size, in CSS pixels. Call every frame, after SetElements.
        /// The floor is the viewport bottom, so scrolling moves it: Slugcats
        /// standing on it ride along (down until they land on a ledge), and a
        /// rising floor scoops up any Slugcat it reaches. Both are pure
        /// position shifts, so scrolling never launches anyone.
        /// </summary>
        [JSExport]
        public static void SetViewport(double scrollX, double scrollY, int width, int height)
        {
            viewOrigin = new Vec2(scrollX, scrollY);
            sounds.ViewOrigin = viewOrigin;
            if (!environment.SetView(scrollX, scrollY, width, height)) return;
            // Rebuild now (not at the next Frame) so the floor move below sees
            // the current ledges, including ones that just came into view.
            world.RefreshFromSnapshots(environment.Snapshot(), environment.GetMonitors());
            MoveFloor(DesktopWorldTransform.ToSimulationLength(environment.FloorY));
        }

        private static void MoveFloor(double newFloor)
        {
            double oldFloor = floorY;
            floorY = newFloor;
            double drop = newFloor - oldFloor;
            if (Math.Abs(drop) < 0.000001) return;
            for (int i = 0; i < pets.Count; i++)
            {
                PetSimulation pet = pets[i];
                if (pet.Slugcat.IsGrabbed) continue;
                double bottom = pet.BodyBottom;
                if (drop > 0.0 && bottom >= oldFloor - FloorRiderTolerance)
                {
                    // Riding the floor down: stop on the first ledge in the way.
                    pet.Shift(new Vec2(0.0, Math.Max(0.0, DistanceToLedgeBelow(pet, drop))));
                }
                else if (bottom > newFloor)
                {
                    // The floor rose into it: scoop it up onto the floor.
                    pet.Shift(new Vec2(0.0, newFloor - bottom));
                }
            }
        }

        /// <summary>
        /// How far the pet can move straight down (up to maxDrop) before one of
        /// its body chunks lands on an element's top edge.
        /// </summary>
        private static double DistanceToLedgeBelow(PetSimulation pet, double maxDrop)
        {
            double best = maxDrop;
            IList<DesktopSurface> surfaces = world.Surfaces;
            BodyChunk[] chunks = pet.Slugcat.BodyChunks;
            for (int c = 0; c < chunks.Length; c++)
            {
                BodyChunk chunk = chunks[c];
                double bottom = chunk.Position.Y + chunk.Radius;
                double reach = Math.Max(0.0, chunk.Radius - 1.0);
                for (int s = 0; s < surfaces.Count; s++)
                {
                    DesktopSurface surface = surfaces[s];
                    if (surface.Kind != DesktopSurfaceKind.WindowTop) continue;
                    double gap = surface.Top - bottom;
                    if (gap < 0.0 || gap >= best) continue;
                    if (chunk.Position.X < surface.Left - reach ||
                        chunk.Position.X > surface.Right + reach) continue;
                    best = gap;
                }
            }
            return best;
        }

        private static Vec2 ViewportToSimulation(double x, double y)
        {
            return DesktopWorldTransform.ToSimulation(new Vec2(x, y) + viewOrigin);
        }

        /// <summary>
        /// Spawns a Slugcat with its hips at viewport point (x, y). Returns its id
        /// (stable until RemovePet), or 0 when maxSlugcats are already active.
        /// </summary>
        /// <param name="slugcat">white, yellow, red, gourmand, artificer, spearmaster, rivulet, saint</param>
        /// <param name="seed">Personality/decision seed; vary it so pets act independently.</param>
        [JSExport]
        public static int AddPet(string slugcat, double x, double y, int seed)
        {
            if (pets.Count >= maximumPets) return 0;
            PetSimulation pet = new PetSimulation(world,
                ViewportToSimulation(x, y),
                ParseSlugcat(slugcat), seed, spawnCount++, catalog.IsEmpty ? null : catalog);
            pet.Mouse.ApplySample(pointer, false, false, false, false, SimulationConstants.LogicStepSeconds);
            int id = nextPetId++;
            pets.Add(pet);
            petsById.Add(id, pet);
            petCollisions.Add(pet);
            if (soundEnabled) pet.Slugcat.SetAudioSink(sounds, id.ToString(CultureInfo.InvariantCulture));
            return id;
        }

        /// <summary>
        /// Sound on or off (off by default). While off, no sound events are
        /// produced at all; while on, the page collects them with TakeSounds
        /// after each Frame and plays them.
        /// </summary>
        [JSExport]
        public static void SetSound(bool enabled)
        {
            if (soundEnabled == enabled) return;
            soundEnabled = enabled;
            foreach (KeyValuePair<int, PetSimulation> pair in petsById)
                pair.Value.Slugcat.SetAudioSink(enabled ? sounds : null,
                    pair.Key.ToString(CultureInfo.InvariantCulture));
        }

        /// <summary>Sound events since the last call (format in WebSoundSink); "" if none.</summary>
        [JSExport]
        public static string TakeSounds()
        {
            return sounds.Take();
        }

        /// <summary>
        /// One ability-rest config entry ("default" or a character name such as
        /// artificer, saint, spearmaster). Returns false for an unknown key.
        /// </summary>
        [JSExport]
        public static bool SetAbilityRest(string key, double minSeconds, double maxSeconds)
        {
            return AbilityRestConfig.TrySet(key, minSeconds, maxSeconds);
        }

        /// <summary>
        /// One drop-off config entry ("default" or a character name): the rest
        /// between deliberate hops off a ledge, and how eager the character is
        /// to hop (1 = built-in, 0 = never). Returns false for an unknown key.
        /// </summary>
        [JSExport]
        public static bool SetDropOff(string key, double minSeconds, double maxSeconds, double eagerness)
        {
            return DropOffConfig.TrySet(key, minSeconds, maxSeconds, eagerness);
        }

        /// <summary>Whether Slugcats bump into each other (off by default).</summary>
        [JSExport]
        public static void SetPetCollision(bool enabled)
        {
            petCollisions.Enabled = enabled;
        }

        [JSExport]
        public static void RemovePet(int id)
        {
            PetSimulation pet;
            if (!petsById.TryGetValue(id, out pet)) return;
            if (grabbed == pet) grabbed = null;
            pet.Slugcat.SetAudioSink(null, null); // stops its sounds (loops) if sound is on
            pets.Remove(pet);
            petsById.Remove(id);
            petCollisions.Remove(pet);
            petLooks.Remove(pet);
        }

        /// <summary>
        /// Starts (or replaces) a Dress My Slugcat skin. Then AddSkinSheet for
        /// each of its sprite sheets, SetSkinPartColor for its default colors,
        /// and FinishSkin.
        /// </summary>
        [JSExport]
        public static void BeginSkin(string skinId)
        {
            WebSkin skin = new WebSkin(skinId);
            WebSkin old;
            if (skins.TryGetValue(skinId, out old))
                foreach (WebLook look in petLooks.Values) look.ReplaceSkin(old, skin);
            skins[skinId] = skin;
        }

        /// <summary>
        /// One of a skin's sprite sheets: its sprite names and, per sprite, frame
        /// x, y, w, h; spriteSourceSize x, y, w, h; sourceSize w, h, plus whether
        /// it's drawn in color (1) or grayscale (0). Returns the atlas index the
        /// page shows the sheet's image under.
        /// </summary>
        [JSExport]
        public static int AddSkinSheet(string skinId,
            [JSMarshalAs<JSType.Array<JSType.String>>] string[] names,
            [JSMarshalAs<JSType.Array<JSType.Number>>] int[] rects,
            [JSMarshalAs<JSType.Array<JSType.Number>>] int[] authored)
        {
            WebSkin skin;
            if (!skins.TryGetValue(skinId, out skin)) return -1;
            int index = catalog.ReserveAtlas();
            skin.AddSheet(index, names, rects, authored);
            return index;
        }

        /// <summary>A part's default color (ARGB) from the skin's metadata.json, e.g. "BODY" or "TAIL".</summary>
        [JSExport]
        public static void SetSkinPartColor(string skinId, string part, int argb)
        {
            WebSkin skin;
            if (skins.TryGetValue(skinId, out skin)) skin.SetPartColor(part, Color.FromArgb(argb));
        }

        /// <summary>Finishes loading a skin; returns the body parts it provides, comma-separated.</summary>
        [JSExport]
        public static string FinishSkin(string skinId)
        {
            WebSkin skin;
            if (!skins.TryGetValue(skinId, out skin)) return "";
            skin.Finish();
            return string.Join(",", skin.Parts);
        }

        [JSExport]
        public static void RemoveSkin(string skinId)
        {
            WebSkin skin;
            if (!skins.TryGetValue(skinId, out skin)) return;
            skins.Remove(skinId);
            foreach (WebLook look in petLooks.Values) look.ReplaceSkin(skin, null);
        }

        /// <summary>
        /// A Slugcat's look. Per part (DMS names: HEAD, BODY, TAIL, ...): the
        /// loaded skin it's drawn from ("" or an unknown id: the game's sprites;
        /// WebLook.EmptySkinId: not drawn) and its color (ARGB; 0: the default). tailShape is DMS's tail
        /// length (segments), wideness and roundness, or empty for the
        /// character's own tail; asymmetricTail: see WebLook.AsymmetricTail.
        /// All empty: the game's look.
        /// </summary>
        [JSExport]
        public static void SetPetLook(int id,
            [JSMarshalAs<JSType.Array<JSType.String>>] string[] parts,
            [JSMarshalAs<JSType.Array<JSType.String>>] string[] skinIds,
            [JSMarshalAs<JSType.Array<JSType.Number>>] int[] colors,
            [JSMarshalAs<JSType.Array<JSType.Number>>] double[] tailShape,
            bool asymmetricTail)
        {
            PetSimulation pet;
            if (!petsById.TryGetValue(id, out pet)) return;
            WebLook previous;
            petLooks.TryGetValue(pet, out previous);
            WebLook look = new WebLook();
            for (int i = 0; i < parts.Length; i++)
            {
                if (i < skinIds.Length && string.Equals(skinIds[i], WebLook.EmptySkinId, StringComparison.OrdinalIgnoreCase))
                {
                    look.HidePart(parts[i]);
                    continue;
                }
                WebSkin skin = null;
                if (i < skinIds.Length && !string.IsNullOrEmpty(skinIds[i])) skins.TryGetValue(skinIds[i], out skin);
                Color? color = i < colors.Length && colors[i] != 0 ? Color.FromArgb(colors[i]) : (Color?)null;
                look.SetPart(parts[i], skin, color);
            }
            look.SetTailShape(tailShape, previous);
            look.AsymmetricTail = asymmetricTail;
            pet.SetTailShape(look.Tail);
            if (look.IsEmpty) petLooks.Remove(pet);
            else petLooks[pet] = look;
        }

        [JSExport]
        public static void SetSlugcat(int id, string slugcat)
        {
            PetSimulation pet;
            if (petsById.TryGetValue(id, out pet)) pet.SetSelectedSlugcat(ParseSlugcat(slugcat));
        }

        /// <summary>
        /// True when the Slugpup sprites (More Slugcats atlas) are registered,
        /// which SetPup needs. Same rule as the desktop Slugpup checkbox.
        /// </summary>
        [JSExport]
        public static bool CanUsePup()
        {
            AtlasElement ignored;
            return catalog.TryGetElement("HeadC0", out ignored) &&
                catalog.TryGetElement("PFaceA0", out ignored);
        }

        /// <summary>Slugpup look on or off (appearance only; behavior is unchanged).</summary>
        [JSExport]
        public static void SetPup(int id, bool pup)
        {
            PetSimulation pet;
            if (petsById.TryGetValue(id, out pet)) pet.SetPupAppearance(pup && CanUsePup());
        }

        /// <summary>
        /// Holds a Slugcat in place (PetSimulation.StayPut): it looks around and
        /// can be picked up, but doesn't walk about.
        /// </summary>
        [JSExport]
        public static void SetPetStill(int id, bool still)
        {
            PetSimulation pet;
            if (petsById.TryGetValue(id, out pet)) pet.StayPut = still;
        }

        /// <summary>T-poses a Slugcat (PetSimulation.TPose): arms held out to show them off.</summary>
        [JSExport]
        public static void SetPetTPose(int id, bool raised)
        {
            PetSimulation pet;
            if (petsById.TryGetValue(id, out pet)) pet.TPose = raised;
        }

        /// <param name="size">Small, Normal or Large</param>
        [JSExport]
        public static void SetSize(int id, string size)
        {
            PetSimulation pet;
            SlugcatSize value;
            if (petsById.TryGetValue(id, out pet) && Enum.TryParse(size, true, out value))
                pet.SetSize(value);
        }

        /// <summary>
        /// The terrain elements, front to back, as flat [id, x, y, width, height, ...]
        /// in page pixels (getBoundingClientRect plus scroll), so scrolling
        /// leaves them unchanged. Ids must stay stable for the same element.
        /// </summary>
        [JSExport]
        public static void SetElements([JSMarshalAs<JSType.Array<JSType.Number>>] int[] data)
        {
            if (environment.Update(data, movedIds))
            {
                needsFullRefresh = true;
                return;
            }
            if (movedIds.Count == 0) return;
            // An element really moved on the page (layout change, animation):
            // same path as a dragged desktop window, translating the existing
            // surfaces in place instead of rebuilding them.
            world.BeginLiveWindowTranslationBatch();
            for (int i = 0; i < movedIds.Count; i++)
            {
                if (world.ApplyLiveWindowTranslation(new IntPtr(movedIds[i])) ==
                    LiveWindowTranslationResult.RequiresFullRefresh)
                    needsFullRefresh = true;
            }
        }

        /// <param name="pressedSinceLastFrame">A press that may already be released again.</param>
        [JSExport]
        public static void SetPointer(double x, double y, bool left, bool right, bool pressedSinceLastFrame)
        {
            pointer = ViewportToSimulation(x, y);
            pointerLeft = left;
            pointerRight = right;
            if (pressedSinceLastFrame) pointerPressedSinceFrame = true;
        }

        /// <summary>
        /// True if viewport point (x, y) is on a Slugcat; that Slugcat is then
        /// held until PointerUp, and meows (Push To Meow animation, plus the
        /// sound when sound is on).
        /// </summary>
        [JSExport]
        public static bool PointerDown(double x, double y)
        {
            Vec2 screen = new Vec2(x, y) + viewOrigin;
            for (int i = pets.Count - 1; i >= 0; i--)
            {
                if (pets[i].HitTestSlugcat(screen) && pets[i].TryGrabSlugcat(screen))
                {
                    grabbed = pets[i];
                    grabbed.Meow();
                    return true;
                }
            }
            return false;
        }

        [JSExport]
        public static void PointerUp()
        {
            if (grabbed == null) return;
            grabbed.ReleaseSlugcat();
            grabbed = null;
        }

        /// <summary>
        /// Advances every Slugcat by real elapsed seconds and returns the draw
        /// commands (layout in DrawCommandBuffer). now is a monotonic clock in seconds.
        /// </summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Array<JSType.Number>>]
        public static double[] Frame(double elapsed, double now)
        {
            elapsed = Math.Max(0.0, Math.Min(elapsed, 0.25));
            refreshAccumulator += elapsed;
            if (needsFullRefresh || refreshAccumulator >= SimulationConstants.WindowRefreshSeconds)
            {
                refreshAccumulator %= SimulationConstants.WindowRefreshSeconds;
                needsFullRefresh = false;
                world.RefreshFromSnapshots(environment.Snapshot(), environment.GetMonitors());
            }

            for (int i = 0; i < pets.Count; i++)
            {
                pets[i].Mouse.ApplySample(pointer, pointerLeft, pointerRight, false,
                    pointerPressedSinceFrame, elapsed);
                pets[i].Advance(elapsed, now);
            }
            pointerPressedSinceFrame = false;

            draw.BeginFrame(pets.Count, viewOrigin);
            for (int i = 0; i < pets.Count; i++)
            {
                SlugcatPose pose = pets[i].BuildPose();
                Slugcat slugcat = pets[i].Slugcat;
                ISpriteCatalog atlas = catalog.IsEmpty ? null : catalog;
                WebLook look;
                petLooks.TryGetValue(pets[i], out look);
                draw.BeginPet(pose, look);
                // Draw order: spears behind, body, then
                // Saint's tongue, spears in front and particles.
                SlugcatSpriteComposer.ComposeSpears(slugcat, pose, pose.TimeStacker, false, atlas, draw);
                SlugcatSpriteComposer.ComposeCharacter(pose, IsProfileAvailable(pose.SelectedSlugcat), draw);
                SlugcatSpriteComposer.ComposeAbilityObjects(slugcat, pose, pose.TimeStacker, atlas, draw);
                draw.EndPet();
            }
            return draw.ToArray();
        }

        /// <summary>
        /// Debug info: [centerX, centerY (page px), standing-on element id
        /// (0 = none, negative = viewport floor/edges), isGrabbed (0/1),
        /// current AI behavior (DesktopBehavior enum value, e.g. 12 = DropDown),
        /// opacity (0..1; below 1 while Watcher is vanishing)].
        /// </summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Array<JSType.Number>>]
        public static double[] GetPetState(int id)
        {
            PetSimulation pet;
            if (!petsById.TryGetValue(id, out pet)) return new double[0];
            Slugcat slugcat = pet.Slugcat;
            Vec2 center = DesktopWorldTransform.ToDesktop(slugcat.Center);
            long surface = slugcat.BodyChunks[1].SupportingSurfaceId != 0
                ? slugcat.BodyChunks[1].SupportingSurfaceId
                : slugcat.BodyChunks[0].SupportingSurfaceId;
            WatcherAbilityController watcher = slugcat.AbilityController as WatcherAbilityController;
            return new[] { center.X, center.Y, surface, slugcat.IsGrabbed ? 1.0 : 0.0,
                (double)pet.AI.Behavior, watcher != null ? watcher.Opacity : 1.0 };
        }

        /// <summary>
        /// A Slugcat's body, to continue it on another page: [chestX, chestY,
        /// hipsX, hipsY (page px), chestVX, chestVY, hipsVX, hipsVY (simulation
        /// units per tick), facing (-1 or 1)]; empty for an unknown id.
        /// </summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Array<JSType.Number>>]
        public static double[] GetPetMotion(int id)
        {
            PetSimulation pet;
            if (!petsById.TryGetValue(id, out pet)) return new double[0];
            BodyChunk chest = pet.Slugcat.BodyChunks[0], hips = pet.Slugcat.BodyChunks[1];
            Vec2 c = DesktopWorldTransform.ToDesktop(chest.Position);
            Vec2 h = DesktopWorldTransform.ToDesktop(hips.Position);
            return new[] { c.X, c.Y, h.X, h.Y, chest.Velocity.X, chest.Velocity.Y,
                hips.Velocity.X, hips.Velocity.Y, pet.Slugcat.State.Facing };
        }

        /// <summary>Puts a Slugcat's body where GetPetMotion (on this or another page) described it.</summary>
        [JSExport]
        public static void SetPetMotion(int id, [JSMarshalAs<JSType.Array<JSType.Number>>] double[] motion)
        {
            PetSimulation pet;
            if (motion == null || motion.Length < 9 || !petsById.TryGetValue(id, out pet)) return;
            pet.Place(
                DesktopWorldTransform.ToSimulation(new Vec2(motion[0], motion[1])),
                DesktopWorldTransform.ToSimulation(new Vec2(motion[2], motion[3])),
                new Vec2(motion[4], motion[5]),
                new Vec2(motion[6], motion[7]),
                (int)motion[8]);
        }

        private static bool IsProfileAvailable(SlugcatId id)
        {
            bool available;
            if (profileAvailable.TryGetValue(id, out available)) return available;
            string missing;
            available = !catalog.IsEmpty &&
                SlugcatGraphicsProfiles.Get(id).IsAvailable(catalog, out missing);
            profileAvailable[id] = available;
            return available;
        }

        private static SlugcatId ParseSlugcat(string name)
        {
            SlugcatId id;
            return Enum.TryParse(name, true, out id) ? id : SlugcatId.White;
        }
    }
}
