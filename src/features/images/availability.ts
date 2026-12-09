import { ACCOUNT_CHANGED } from "@alwith/module-chat/settings"
import { createImageAvailability } from "@alwith/module-media"

import { client } from "@/lib/client"

import { imagePreferences } from "./preferences"

export const { useImageAvailability } = createImageAvailability({
  client: () => client,
  preferences: imagePreferences,
  accountChanged: ACCOUNT_CHANGED
})
