// Like the web app, which saves what the user types only from time to time, and
// when its page goes away.
export const PAGE_WITH_DRAFT = `
    <textarea></textarea>
    <script>
        const textarea = document.querySelector("textarea");
        textarea.value = localStorage.getItem("draft");
        addEventListener("beforeunload", () => {
            localStorage.setItem("draft", textarea.value);
        });
    </script>`;
