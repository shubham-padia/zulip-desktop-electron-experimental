const $heading = document.createElement("h1");
$heading.textContent = "Zulip";
document.querySelector("#app")!.replaceChildren($heading);

export {};
