import type {MenuItemConstructorOptions} from "electron/main";

// Puts a line between the groups, but not next to an empty group.
export function join_menu_groups(
    groups: readonly (readonly MenuItemConstructorOptions[])[],
): MenuItemConstructorOptions[] {
    return groups
        .filter((group) => group.length > 0)
        .flatMap((group, index) => (index === 0 ? group : [{type: "separator"}, ...group]));
}
