import { supabaseEnv } from "@/lib/supabase/env";

// The main app's photos bucket (supabase/captions.sql there). It's public,
// so a photo's URL can be built without a request.
export const PHOTO_BUCKET = "photos";
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function photoUrl(path: string) {
  return `${supabaseEnv().url}/storage/v1/object/public/${PHOTO_BUCKET}/${path}`;
}

// Test photos uploaded here: <user id>/chain-runs/<uuid>.<ext>. The first
// folder has to be the uploader's id (the bucket's insert policy), and the
// second keeps them apart from photos posted in the main app.
export const RUN_PHOTO_FOLDER = "chain-runs";

export function runPhotoPath(userId: string, contentType: string) {
  const ext = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1];
  return `${userId}/${RUN_PHOTO_FOLDER}/${crypto.randomUUID()}.${ext}`;
}

export function isRunPhoto(path: string) {
  return path.split("/")[1] === RUN_PHOTO_FOLDER;
}
