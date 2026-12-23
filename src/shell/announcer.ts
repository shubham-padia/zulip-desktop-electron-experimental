// TypeScript doesn't know this function yet.
declare const document: Document & {ariaNotify: (announcement: string) => void};

const LIVE_REGIONS = '[aria-live], [role="alert"], [role="status"]';

// Orca, the screen reader on Linux, only follows the live regions of one page in
// a window, which is an organization's page as soon as there is one.  But it says
// every notification, whichever page it comes from.
export function announce_live_regions(root: HTMLElement): void {
    const observer = new MutationObserver((mutations) => {
        const changed_regions = new Set(mutations.flatMap((mutation) => find_regions(mutation)));
        for (const region of changed_regions) {
            // Sometimes Orca does follow this page, such as after a menu, and
            // would say the message twice.
            region.ariaLive = "off";
            const text = region.textContent.replaceAll(/\s+/gu, " ").trim();
            if (region.isConnected && text !== "" && !describes_focused_field(region)) {
                document.ariaNotify(text);
            }
        }
    });
    observer.observe(root, {childList: true, characterData: true, subtree: true});
}

function find_regions({target, addedNodes: added_nodes}: MutationRecord): Element[] {
    const element = target instanceof Element ? target : target.parentElement;
    const region = element?.closest(LIVE_REGIONS);
    if (region !== null && region !== undefined) {
        return [region];
    }
    // As with a live region, only an alert says what it has from the start.
    return [...added_nodes].flatMap((node) =>
        node instanceof Element
            ? [node, ...node.querySelectorAll("*")].filter(({role}) => role === "alert")
            : [],
    );
}

// Orca already says it when the description of the focused field changes.
function describes_focused_field(region: Element): boolean {
    const {activeElement: focused} = document;
    const description = region.closest("[id]");
    return (
        description !== null &&
        focused?.getAttribute("aria-describedby")?.split(" ").includes(description.id) === true
    );
}
