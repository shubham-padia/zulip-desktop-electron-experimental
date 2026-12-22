import assert from "node:assert/strict";
import {test} from "node:test";

import {find_release_notes} from "../../tools/release-notes.ts";

const changelog = `# Version history

### v6.0.10 --2027-02-28

- Tenth.

### v6.0.1 --2027-01-31

**Fixes**:

- First.

### v6.0.0 --2027-01-01
`;

test("finds the notes of one version", () => {
    assert.equal(find_release_notes(changelog, "v6.0.1"), "**Fixes**:\n\n- First.");
    assert.equal(find_release_notes(changelog, "v6.0.10"), "- Tenth.");
});

test("fails without notes", () => {
    for (const tag of ["v6.0.0", "v6.0.2", ""]) {
        assert.throws(() => find_release_notes(changelog, tag), /has no notes/);
    }
});

test("fails without a release date", () => {
    const unfinished = "### v6.0.0 --unreleased\n\n- First.\n";
    assert.throws(() => find_release_notes(unfinished, "v6.0.0"), /has no release date/);
});
