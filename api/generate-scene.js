export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const apiToken = process.env.CLOUDFLARE_API_TOKEN;
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const missing = [];
    if (!apiToken) missing.push("CLOUDFLARE_API_TOKEN");
    if (!accountId) missing.push("CLOUDFLARE_ACCOUNT_ID");
    if (missing.length) return res.status(500).json({
      error: "Cloudflare is not configured in Vercel.",
      diagnostic: { stage: "config", missing }
    });
    if (!/^[a-f0-9]{32}$/i.test(accountId.trim())) return res.status(500).json({
      error: "CLOUDFLARE_ACCOUNT_ID is incorrect. Enter the 32-character Account ID from Cloudflare, not a URL or API endpoint, then redeploy.",
      diagnostic: { stage: "config", issue: "invalid_account_id_format" }
    });

    const body = req.body || {};
    const visual = typeof body.visual === "string" ? body.visual.trim() : "";
    const style = typeof body.style === "string" ? body.style.trim() : "Roblox 3D";
    const characters = typeof body.characters === "string" ? body.characters.trim() : "";
    const sceneNumber = Number.isInteger(body.sceneNumber) ? body.sceneNumber : 1;
    if (!visual) return res.status(400).json({ error: "A scene visual description is required." });
    if (visual.length > 1400 || characters.length > 900 || style.length > 40) {
      return res.status(400).json({ error: "Scene description is too long. Shorten it and try again." });
    }

    // Option A (Pratibimb Scene 4): the viewer avatar is the main figure; Akash and Maya
    // appear only as faint reflections inside the mirror. Text is added in the WebM export.
    const scene4Rule = (sceneNumber === 4 && /Akash|अकाश|Maya|माया/.test(characters))
      ? "Main figure is the generic blocky viewer avatar. Akash and Maya must NOT appear as full figures; show them only as faint, subtle reflections inside the antique mirror. Do not render any text or titles."
      : "";
    const prompt = [
      "Create one cinematic vertical 9:16 storyboard frame for a short video.",
      "Scene number: " + sceneNumber + ".",
      "Visual direction: " + visual + ".",
      characters ? "Recurring character appearance references (describe faithfully): " + characters + "." : "",
      "Art style: " + style + ".",
      "Composition: clear focal subject, readable action, cinematic lighting, detailed environment, polished professional quality.",
      "Keep faces, hair, clothing colors and body proportions consistent with the character descriptions.",
      "No text, subtitles, logos, watermarks, borders, contact sheets, split panels, or extra characters not described.",
      scene4Rule
    ].filter(Boolean).join(" ");

    const endpoint = "https://api.cloudflare.com/client/v4/accounts/" +
      encodeURIComponent(accountId) + "/ai/run/@cf/black-forest-labs/flux-1-schnell";
    let response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Authorization": "Bearer " + apiToken, "Content-Type": "application/json" },
        body: JSON.stringify({ prompt })
      });
    } catch (error) {
      return res.status(502).json({
        error: "Could not connect to Cloudflare Workers AI. Check network access and try again.",
        diagnostic: { stage: "network", issue: error && error.name === "AbortError" ? "timeout" : "connection_failed" }
      });
    }

    let data = await response.json().catch(() => ({}));

    // Cloudflare's safety filter can occasionally flag a harmless horror storyboard prompt.
    // Retry Scene 4 once with a family-friendly mirror-fantasy description.
    const firstMessage = Array.isArray(data.errors) && data.errors[0] && data.errors[0].message || "";
    if (sceneNumber === 4 && response.status === 400 && /nsfw|safety|moderation/i.test(firstMessage)) {
      // Keep the scene's original visual and character references; only soften words
      // that commonly trigger false positives. Prompt structure matches the main prompt.
      const softened = visual
        .replace(/\b(blood|bloody|gore|corpse|dead body|injur\w*|wound\w*|weapon\w*|violen\w*|kill\w*|scream\w*|terrif\w*|monster\w*)\b/gi, "mysterious")
        .replace(/\s+/g, " ").trim();
      const safePrompt = [
        "Create one family-friendly, non-graphic fictional block-style 3D storyboard frame for a short video.",
        "Scene number: " + sceneNumber + ".",
        "Visual direction: " + softened + ".",
        characters ? "Recurring character appearance references (describe faithfully): " + characters + "." : "",
        "Art style: " + style + ".",
        "Composition: clear focal subject, readable action, cinematic lighting, detailed environment.",
        "Keep faces, hair, clothing colors and body proportions consistent with the character descriptions.",
        "No real people, no injury, no violence, no weapons, no blood, no text, no logos, no watermarks, no extra characters not described.",
        scene4Rule
      ].filter(Boolean).join(" ");
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: { "Authorization": "Bearer " + apiToken, "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: safePrompt })
        });
        data = await response.json().catch(() => ({}));
      } catch (error) {
        return res.status(502).json({
          error: "Cloudflare retry could not connect. Please try again.",
          diagnostic: { stage: "network", issue: "safe_retry_failed" }
        });
      }
    }

    if (!response.ok || data.success === false) {
      const cloudflareMessage = Array.isArray(data.errors) && data.errors[0] && data.errors[0].message;
      if (response.status === 401 || response.status === 403) return res.status(response.status).json({
        error: "Cloudflare rejected the token. Check its Workers AI permission.",
        diagnostic: { stage: "auth", httpStatus: response.status }
      });
      if (response.status === 429) return res.status(429).json({
        error: "Cloudflare rate limit reached. Wait a little and try again.",
        diagnostic: { stage: "rate_limit", httpStatus: 429 }
      });
      if (response.status === 404) return res.status(502).json({
        error: "Cloudflare could not find the account or AI model. Check the Account ID and model availability.",
        diagnostic: { stage: "account_or_model", httpStatus: 404 }
      });
      if (response.status >= 500) return res.status(502).json({
        error: "Cloudflare Workers AI is temporarily unavailable. Try again later.",
        diagnostic: { stage: "cloudflare_outage", httpStatus: response.status }
      });
      return res.status(502).json({
        error: cloudflareMessage || "Cloudflare scene image generation failed.",
        diagnostic: { stage: "cloudflare_request", httpStatus: response.status }
      });
    }
    const image = data.result && data.result.image;
    if (typeof image !== "string" || !image) return res.status(502).json({
      error: "Cloudflare returned no image.",
      diagnostic: { stage: "no_image" }
    });
    return res.status(200).json({ imageDataUrl: "data:image/png;base64," + image, model: "@cf/black-forest-labs/flux-1-schnell" });
  } catch (error) {
    return res.status(500).json({
      error: "Server error while generating the scene image.",
      diagnostic: { stage: "server" }
    });
  }
}