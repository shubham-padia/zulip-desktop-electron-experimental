import type {Organization} from "./organization_store.ts";

// Whether these are two accounts on one server, even if only one of them has
// found out yet that the server has moved.
export function had_same_address(first: Organization, second: Organization): boolean {
    const second_urls = new Set([second.url, ...(second.earlier_urls ?? [])]);
    return [first.url, ...(first.earlier_urls ?? [])].some((url) => second_urls.has(url));
}
