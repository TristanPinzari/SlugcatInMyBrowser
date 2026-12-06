namespace RainWorldDesktopPet.RainWorld
{
    /// <summary>
    /// Sprite metadata lookup for the pose/animation code, which needs to know
    /// whether a sprite exists and how big it is, but never touches pixels. The
    /// browser host implements it from the registered .simmatlas files
    /// (WebSpriteCatalog); the page draws the pixels itself.
    /// </summary>
    public interface ISpriteCatalog
    {
        bool TryGetElement(string name, out AtlasElement element);
    }
}
