import { CHARACTERS_UPDATED_EVENT, loadCharacters } from "@/lib/character-storage";
import {
  CHAT_APP_SETTINGS_UPDATED_EVENT,
  loadChatAppSettings,
  loadChatSessions,
  loadChatContacts,
  pushChatMessage,
} from "@/lib/chat-storage";
import {
  USER_IDENTITIES_UPDATED_EVENT,
  loadUserIdentities,
  resolveUserIdentity,
} from "@/lib/settings-storage";

const avatars = () => new Map(loadCharacters().map((c) => [c.id, c.avatar || ""]));
const identities = () => new Map(loadUserIdentities().map((u) => [u.id, u.avatarUrl || ""]));

// Snapshot values rather than objects: avatar acceptance can mutate the character cache in place.
export function watchAvatarNotices() {
  let chars = avatars(),
    users = identities(),
    globalAvatar = loadChatAppSettings().globalChatUserAvatar || "";
  function refresh() {
    const nextChars = avatars(),
      nextUsers = identities(),
      nextGlobal = loadChatAppSettings().globalChatUserAvatar || "";
    const oldChars = chars,
      oldUsers = users,
      oldGlobal = globalAvatar;
    chars = nextChars;
    users = nextUsers;
    globalAvatar = nextGlobal;
    const userChanged =
      oldGlobal !== nextGlobal ||
      (!nextGlobal && [...users].some(([id, url]) => oldUsers.has(id) && oldUsers.get(id) !== url));
    if (!userChanged && ![...chars].some(([id, url]) => oldChars.has(id) && oldChars.get(id) !== url)) return;
    const contacts = new Map(loadChatContacts().map((c) => [c.id, c.characterId]));
    const names = new Map(loadCharacters().map((c) => [c.id, c.name]));
    for (const session of loadChatSessions()) {
      if (session.isGroup || session.isBlacklisted || session.isSpectator) continue;
      const id = contacts.get(session.contactId) || session.contactId;
      const send = (content: string) => {
        pushChatMessage({ sessionId: session.id, role: "system", noticeKind: "avatar", content });
        window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
      };
      if (oldChars.has(id) && chars.has(id) && oldChars.get(id) !== chars.get(id))
        send(`${session.alias || names.get(id) || "TA"} 更换了头像`);
      if (!userChanged || session.userAvatarOverride || session.notifyCharacterOnUserAvatarChange === false)
        continue;
      const uid = resolveUserIdentity(id, "chat")?.id || "";
      if ((oldGlobal || oldUsers.get(uid) || "") !== (nextGlobal || users.get(uid) || ""))
        send("你更换了头像");
    }
  }
  const events = [CHARACTERS_UPDATED_EVENT, USER_IDENTITIES_UPDATED_EVENT, CHAT_APP_SETTINGS_UPDATED_EVENT];
  for (const key of events) window.addEventListener(key, refresh);
  return () => {
    for (const key of events) window.removeEventListener(key, refresh);
  };
}
