// The web app plays notification sounds itself.  Skip only those, so that
// videos keep their sound.
//
// This runs in the web app's world, so it cannot use anything outside the
// function.
export function silence_notification_sounds(may_play: () => boolean): void {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- It is called with a "this" below.
    const original_play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = async function (this: HTMLMediaElement): Promise<void> {
        // The browser needs a moment to choose one of several sources.
        const address = this.currentSrc || this.src || this.querySelector("source")?.src;
        const url = URL.parse(address ?? "");
        const is_notification_sound =
            url?.origin === window.location.origin &&
            url.pathname.startsWith("/static/audio/notification_sounds/");
        if (is_notification_sound && !may_play()) {
            return;
        }
        await original_play.call(this);
    };
}
