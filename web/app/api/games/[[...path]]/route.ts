export async function POST(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  const { path = [] } = await context.params;
  if (
    path.length &&
    (path.length !== 2 ||
      !["step", "probabilities"].includes(path[1]) ||
      !/^[a-f0-9-]{36}$/.test(path[0]))
  )
    return Response.json({ detail: "Unknown route" }, { status: 404 });
  try {
    const response = await fetch(
      `${process.env.ENGINE_URL || "http://127.0.0.1:8000"}/games${path.length ? "/" + path.join("/") : ""}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(await request.json()),
        signal: AbortSignal.timeout(15000),
      },
    );
    return Response.json(await response.json(), { status: response.status });
  } catch {
    return Response.json(
      { detail: "Engine unavailable. Start the Python server and create a new game." },
      { status: 503 },
    );
  }
}
