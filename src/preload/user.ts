import {send_page_message} from "./page_messages.ts";

// Tells the main process who is logged in, so that people can tell two accounts
// on one server apart.  The web app does not say that, but its page can ask the
// server.
export async function report_user(): Promise<void> {
    try {
        const response = await fetch("/json/users/me");
        // Otherwise, nobody is logged in.
        if (response.ok) {
            const answer: unknown = await response.json();
            const user = new Map<string, unknown>(Object.entries(answer ?? {}));
            // The answer has much more, which the app does not need.
            send_page_message("user", {
                full_name: user.get("full_name"),
                delivery_email: user.get("delivery_email"),
                email: user.get("email"),
            });
        }
    } catch {
        // The page asks again when it loads the next time.
    }
}
