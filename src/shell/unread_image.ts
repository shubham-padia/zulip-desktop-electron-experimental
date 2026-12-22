const SIZE = 128;

// Draws a number in a circle.  Returns a data: URL.
export function draw_unread_image(unread_count: number): string {
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const context = canvas.getContext("2d")!;

    context.fillStyle = "#f42020";
    context.beginPath();
    context.arc(SIZE / 2, SIZE / 2, SIZE / 2, 0, 2 * Math.PI);
    context.fill();

    const text = unread_count > 99 ? "99+" : String(unread_count);
    const font_size = {1: 0.75, 2: 0.65, 3: 0.5}[text.length]! * SIZE;
    context.font = `bold ${font_size}px sans-serif`;
    context.fillStyle = "white";
    context.textAlign = "center";
    // The middle of the digits themselves, which have nothing below the line.
    const {actualBoundingBoxAscent: height} = context.measureText(text);
    context.fillText(text, SIZE / 2, (SIZE + height) / 2);
    return canvas.toDataURL();
}
