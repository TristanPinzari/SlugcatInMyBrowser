using System;

namespace RainWorldDesktopPet.Core
{
    public enum SlugcatSize
    {
        Small,
        Normal,
        Large
    }

    public static class SlugcatSizeSettings
    {
        // Rain World v1.11.8 renders gameplay at an internal height of 768.
        // Full HD therefore displays an original sprite pixel at 1080/768.
        public const double DefaultLargeRenderScale = SimulationConstants.CharacterRenderScale;
        public const double DefaultSmallRenderScale = 1080.0 / 768.0;
        public const double DefaultNormalRenderScale =
            (DefaultLargeRenderScale + DefaultSmallRenderScale) * 0.5;

        // Desktop pixels per Rain World pixel for each size. A host can change
        // them (SetRenderScales), e.g. to whole numbers of device pixels so the
        // sprites land on an exact pixel grid; the body's collision radii and
        // movement follow the same scale.
        private static double smallRenderScale = DefaultSmallRenderScale;
        private static double normalRenderScale = DefaultNormalRenderScale;
        private static double largeRenderScale = DefaultLargeRenderScale;

        /// <summary>Sets each size's desktop pixels per Rain World pixel.</summary>
        public static void SetRenderScales(double small, double normal, double large)
        {
            Validate(small, "small");
            Validate(normal, "normal");
            Validate(large, "large");
            smallRenderScale = small;
            normalRenderScale = normal;
            largeRenderScale = large;
        }

        /// <summary>Back to the original scales (1080/768, their average, 2.2).</summary>
        public static void ResetRenderScales()
        {
            SetRenderScales(DefaultSmallRenderScale, DefaultNormalRenderScale, DefaultLargeRenderScale);
        }

        public static double RenderScale(SlugcatSize size)
        {
            switch (size)
            {
                case SlugcatSize.Small: return smallRenderScale;
                case SlugcatSize.Normal: return normalRenderScale;
                case SlugcatSize.Large: return largeRenderScale;
                default: throw new ArgumentOutOfRangeException("size");
            }
        }

        /// <summary>The size's scale relative to the 2.2x reference (CharacterRenderScale).</summary>
        public static double Multiplier(SlugcatSize size)
        {
            return RenderScale(size) / SimulationConstants.CharacterRenderScale;
        }

        private static void Validate(double value, string name)
        {
            if (value <= 0.0 || double.IsNaN(value) || double.IsInfinity(value))
                throw new ArgumentOutOfRangeException(name);
        }
    }
}
