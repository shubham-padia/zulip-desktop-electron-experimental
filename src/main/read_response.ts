// Reads an answer from a server that is not trusted.  Without a limit, it could
// send data without end and fill the memory.
export async function read_response(
    {body}: {body: ReadableStream<Uint8Array> | null},
    maximum_bytes: number,
): Promise<Uint8Array<ArrayBuffer> | "too_large"> {
    if (body === null) {
        return new Uint8Array();
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of body) {
        size += chunk.length;
        if (size > maximum_bytes) {
            // Leaving the loop also ends the request.
            return "too_large";
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}
