export async function POST(request: Request) {
  try {
    const body = await request.json();
    const response = await fetch(
      `${process.env.ENGINE_URL || "http://127.0.0.1:8000"}/analyze`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      },
    );
    return Response.json(await response.json(), { status: response.status });
  } catch {
    return Response.json(
      {
        detail:
          "Analysis unavailable. Check that the engine is running, or try a smaller position.",
      },
      { status: 503 },
    );
  }
}
