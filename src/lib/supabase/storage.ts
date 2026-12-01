/**
 * Upload a food image to Supabase Storage via the authenticated /api/upload endpoint.
 * Returns the public URL of the uploaded image.
 */
export async function uploadMenuImage(file: File): Promise<string> {
  const validMimeTypes = ["image/jpeg", "image/png", "image/webp", "image/avif"];
  if (!validMimeTypes.includes(file.type)) {
    throw new Error("Invalid image format. Please select JPEG, PNG, WebP, or AVIF.");
  }

  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Image exceeds maximum size of 5 MB.");
  }

  const formData = new FormData();
  formData.append("file", file);

  const res = await fetch("/api/upload", {
    method: "POST",
    body: formData,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.publicUrl) {
    throw new Error(data?.error || `Upload failed (${res.status})`);
  }

  return data.publicUrl as string;
}
