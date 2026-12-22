import {$t, isolate} from "../shared/i18n.ts";
import type {SaveFailure} from "../shared/save_failure.ts";

export function describe_save_failure(failure: SaveFailure): string {
    switch (failure.reason) {
        case "failed":
            return $t({
                defaultMessage:
                    "Zulip couldn't save your last change. Check that your disk isn't full, then try again.",
            });
        case "not_allowed":
            return $t(
                {
                    defaultMessage:
                        "Zulip couldn't save your last change, because it isn't allowed to write to {folder}.",
                },
                {folder: isolate(failure.folder)},
            );
    }
}
