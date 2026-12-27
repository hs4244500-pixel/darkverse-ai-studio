export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const apiToken = process.env.CLOUDFLARE_API_TOKEN;
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;

    if (!apiToken || !accountId) {
      return res.status(500).json({ error: "Cloudflare is not configured. Check CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in Vercel." });
    }
    if (!/^[a-f0-9]{32}$/i.test(accountId.trim())) {
      return res.status(500).json({ error: "CLOUDFLARE_ACCOUNT_ID is incorrect. Enter the 32-character Account ID from Cloudflare, not a URL or API endpoint, then redeploy." });
    }

    const body = req.body || {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const appearance = typeof body.appearance === "string" ? body.appearance.trim() : "";
    const style = typeof body.style === "string" ? body.style.trim() : "";

    if (!name || !appearance || !style) {
      return res.status(400).json({ error: "Character name, appearance and visual style are required." });
    }

    if (name.length > 60 || appearance.length > 400 || style.length > 40) {
      return res.status(400).json({ error: "One or more character fields are too long." });
    }

    const prompt = [
      "Create a polished character reference portrait for a recurring fictional character.",
      "Character name: " + name + ".",
      "Appearance and clothing: " + appearance + ".",
      "Art direction: " + style + ".",
      "Show one character only, centered, full body, facing the camera, standing in a neutral relaxed pose.",
      "Use a clean simple studio background, clear silhouette, readable face and clothing details.",
      "Do not add text, captions, logos, watermarks, extra people, props that were not described, or alternate outfits.",
      "Preserve the described facial features, hairstyle, colors and clothing as closely as possible."
    ].join(" ");

    const endpoint = "https://api.cloudflare.com/client/v4/accounts/"
      + encodeURIComponent(accountId)
      + "/ai/run/@cf/black-forest-labs/flux-1-schnell";

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiToken,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ prompt })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || data.success === false) {
      const cloudflareMessage = Array.isArray(data.errors) && data.errors[0] && data.errors[0].message;
      const message = response.status === 401 || response.status === 403
        ? "Cloudflare rejected the API token. Check that the token has permission to run Workers AI models."
        : (cloudflareMessage || "Cloudflare image generation failed. Please try again.");
      return res.status(response.status >= 400 && response.status < 600 ? response.status : 502)
        .json({ error: message });
    }

    const image = data.result && data.result.image;
    if (typeof image !== "string" || !image) {
      return res.status(502).json({ error: "Cloudflare returned no image. Please try again." });
    }

    return res.status(200).json({
      imageDataUrl: "data:image/png;base64," + image,
      model: "@cf/black-forest-labs/flux-1-schnell"
    });
  } catch (error) {
    return res.status(500).json({ error: "Server error while generating the character image." });
  }
}
