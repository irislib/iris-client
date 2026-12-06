export const eventRegex =
  /(?:^|(?<![a-zA-Z0-9_])nostr:@?|(?<![a-zA-Z0-9._+/-])@|(?:https?:\/\/[\w./]+)|iris\.to\/|snort\.social\/e\/|damus\.io\/)(@?note1[023456789acdefghjklmnpqrstuvwxyz]{58})(?![a-zA-Z0-9/])/gi
