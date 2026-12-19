/**
 * Lua scripts for MeetingSessionService atomic Redis structures.
 *
 * KEYS layout used by every script:
 *  1 legacy   meeting:session:<id>
 *  2 meta     meeting:session:<id>:meta
 *  3 parts    meeting:session:<id>:participants
 *  4 devices  meeting:session:<id>:devices
 *  5 identity meeting:session:<id>:identity
 *  6 waiting  meeting:session:<id>:waiting
 *  7 hands    meeting:session:<id>:hands
 *  8 chat     meeting:session:<id>:chat
 *  9 mods     meeting:session:<id>:moderation
 */

const LUA_HELPERS = `
local function is_null(v)
  return v == nil or v == cjson.null
end

local function as_table(v)
  if is_null(v) or type(v) ~= 'table' then
    return {}
  end
  return v
end

local function as_array(v)
  if is_null(v) or type(v) ~= 'table' then
    return {}
  end
  return v
end

local function encode_array(v)
  local arr = as_array(v)
  local n = 0
  for _ in pairs(arr) do
    n = n + 1
  end
  if n == 0 then
    return '[]'
  end
  return cjson.encode(arr)
end

local function bool_flag(v)
  if v == true or v == 1 or v == '1' or v == 'true' then
    return '1'
  end
  return '0'
end

local function expire_session(ttl)
  for i = 2, 9 do
    if redis.call('EXISTS', KEYS[i]) == 1 then
      redis.call('EXPIRE', KEYS[i], ttl)
    end
  end
end

local function write_hash_map(key, map)
  redis.call('DEL', key)
  for field, value in pairs(as_table(map)) do
    if not is_null(value) then
      if type(value) == 'table' then
        redis.call('HSET', key, tostring(field), cjson.encode(value))
      else
        redis.call('HSET', key, tostring(field), tostring(value))
      end
    end
  end
end

local function write_session(session, ttl)
  redis.call('DEL', KEYS[3], KEYS[4], KEYS[5], KEYS[6], KEYS[7], KEYS[8], KEYS[9])

  redis.call('HSET', KEYS[2],
    'meetingId', tostring(session.meetingId or ''),
    'organizationId', tostring(session.organizationId or ''),
    'startedAt', tostring(session.startedAt or ''),
    'purgeAt', is_null(session.purgeAt) and '' or tostring(session.purgeAt or ''),
    'ended', bool_flag(session.ended),
    'hasLiveDoc', bool_flag(session.hasLiveDoc),
    'hasWhiteboard', bool_flag(session.hasWhiteboard),
    'whiteboardId', is_null(session.whiteboardId) and '' or tostring(session.whiteboardId or ''),
    'liveDocEditors', encode_array(session.liveDocEditors),
    'liveDocWriteRequests', encode_array(session.liveDocWriteRequests),
    'whiteboardEditorId', is_null(session.whiteboardEditorId) and '' or tostring(session.whiteboardEditorId or ''),
    'whiteboardWriteRequests', encode_array(session.whiteboardWriteRequests)
  )

  write_hash_map(KEYS[3], session.participants)
  write_hash_map(KEYS[6], session.waitingTickets)

  for sessionId, device in pairs(as_table(session.devices)) do
    if type(device) == 'table' then
      redis.call('HSET', KEYS[4], tostring(sessionId), cjson.encode(device))
      if device.identity and not is_null(device.identity) then
        redis.call('HSET', KEYS[5], tostring(device.identity), tostring(sessionId))
      end
    end
  end

  for participantId, raisedAt in pairs(as_table(session.handsRaised)) do
    if not is_null(raisedAt) then
      redis.call('HSET', KEYS[7], tostring(participantId), tostring(raisedAt))
    end
  end

  redis.call('DEL', KEYS[8])
  for _, message in ipairs(as_array(session.chat)) do
    redis.call('RPUSH', KEYS[8], cjson.encode(message))
  end

  local moderation = as_table(session.moderation)
  redis.call('HSET', KEYS[9],
    'muteAllActive', bool_flag(moderation.muteAllActive),
    'allowParticipantsToUnmute', moderation.allowParticipantsToUnmute == false and '0' or '1',
    'mutedByHost', encode_array(moderation.mutedByHost),
    'recording', is_null(session.recording) and '' or cjson.encode(session.recording)
  )

  expire_session(ttl)
end
`;

export const MIGRATE_LEGACY_SESSION_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
if redis.call('EXISTS', KEYS[2]) == 1 then
  if redis.call('EXISTS', KEYS[1]) == 1 then
    redis.call('DEL', KEYS[1])
  end
  expire_session(ttl)
  return 0
end
if redis.call('EXISTS', KEYS[1]) == 0 then
  return 0
end
local legacyType = redis.call('TYPE', KEYS[1])
if type(legacyType) == 'table' then
  legacyType = legacyType.ok
end
if legacyType ~= 'string' then
  return 0
end
local raw = redis.call('GET', KEYS[1])
if not raw then
  return 0
end
local ok, session = pcall(cjson.decode, raw)
if not ok or type(session) ~= 'table' then
  return redis.error_reply('legacy session JSON is invalid')
end
write_session(session, ttl)
redis.call('DEL', KEYS[1])
return 1
`;

export const SAVE_SESSION_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
local ok, session = pcall(cjson.decode, ARGV[2])
if not ok or type(session) ~= 'table' then
  return redis.error_reply('session JSON is invalid')
end
write_session(session, ttl)
if redis.call('EXISTS', KEYS[1]) == 1 then
  redis.call('DEL', KEYS[1])
end
return 1
`;

export const INIT_SESSION_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
if redis.call('EXISTS', KEYS[2]) == 1 then
  expire_session(ttl)
  return 0
end
local session = {
  meetingId = ARGV[2],
  organizationId = ARGV[3],
  startedAt = ARGV[4],
  purgeAt = '',
  ended = false,
  waitingTickets = {},
  participants = {},
  devices = {},
  handsRaised = {},
  chat = {},
  hasLiveDoc = false,
  hasWhiteboard = false,
  whiteboardId = '',
  liveDocEditors = {},
  liveDocWriteRequests = {},
  whiteboardEditorId = '',
  whiteboardWriteRequests = {},
  recording = cjson.null,
  moderation = {
    muteAllActive = false,
    allowParticipantsToUnmute = true,
    mutedByHost = {}
  }
}
write_session(session, ttl)
return 1
`;

export const TOUCH_DEVICE_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
local sessionId = ARGV[2]
local lastSeenAt = ARGV[3]
local raw = redis.call('HGET', KEYS[4], sessionId)
if not raw then
  return false
end
local device = cjson.decode(raw)
device.lastSeenAt = lastSeenAt
if ARGV[4] ~= '' then
  local patch = cjson.decode(ARGV[4])
  if patch.micEnabled ~= nil then device.micEnabled = patch.micEnabled end
  if patch.cameraEnabled ~= nil then device.cameraEnabled = patch.cameraEnabled end
  if patch.speakerEnabled ~= nil then device.speakerEnabled = patch.speakerEnabled end
  if patch.deviceLabel ~= nil then device.deviceLabel = patch.deviceLabel end
end
local encoded = cjson.encode(device)
redis.call('HSET', KEYS[4], sessionId, encoded)
expire_session(ttl)
return encoded
`;

export const UPSERT_DEVICE_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
local sessionId = ARGV[2]
local encoded = ARGV[3]
local identity = ARGV[4]
local previous = redis.call('HGET', KEYS[4], sessionId)
if previous then
  local prev = cjson.decode(previous)
  if prev.identity and prev.identity ~= identity then
    redis.call('HDEL', KEYS[5], prev.identity)
  end
end
redis.call('HSET', KEYS[4], sessionId, encoded)
if identity ~= '' then
  redis.call('HSET', KEYS[5], identity, sessionId)
end
redis.call('HSET', KEYS[2], 'ended', '0', 'purgeAt', '')
expire_session(ttl)
return 1
`;

export const REMOVE_DEVICE_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
local sessionId = ARGV[2]
local raw = redis.call('HGET', KEYS[4], sessionId)
if not raw then
  expire_session(ttl)
  return {false, 0}
end
local removed = cjson.decode(raw)
redis.call('HDEL', KEYS[4], sessionId)
if removed.identity then
  local mapped = redis.call('HGET', KEYS[5], removed.identity)
  if mapped == sessionId then
    redis.call('HDEL', KEYS[5], removed.identity)
  end
end
local remaining = 0
local devices = redis.call('HGETALL', KEYS[4])
for i = 2, #devices, 2 do
  local device = cjson.decode(devices[i])
  if device.userId == removed.userId then
    remaining = remaining + 1
  end
end
expire_session(ttl)
return {raw, remaining}
`;

export const REMOVE_DEVICES_FOR_USER_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
local userId = ARGV[2]
local exceptSessionId = ARGV[3]
local removed = {}
local devices = redis.call('HGETALL', KEYS[4])
for i = 1, #devices, 2 do
  local sessionId = devices[i]
  local device = cjson.decode(devices[i + 1])
  if device.userId == userId and sessionId ~= exceptSessionId then
    redis.call('HDEL', KEYS[4], sessionId)
    if device.identity then
      local mapped = redis.call('HGET', KEYS[5], device.identity)
      if mapped == sessionId then
        redis.call('HDEL', KEYS[5], device.identity)
      end
    end
    table.insert(removed, devices[i + 1])
  end
end
expire_session(ttl)
return removed
`;

export const PRUNE_STALE_DEVICES_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
local pruned = 0
for i = 2, #ARGV, 2 do
  local sessionId = ARGV[i]
  local expectedLastSeen = ARGV[i + 1]
  local raw = redis.call('HGET', KEYS[4], sessionId)
  if raw then
    local device = cjson.decode(raw)
    if tostring(device.lastSeenAt or '') == expectedLastSeen then
      redis.call('HDEL', KEYS[4], sessionId)
      if device.identity then
        local mapped = redis.call('HGET', KEYS[5], device.identity)
        if mapped == sessionId then
          redis.call('HDEL', KEYS[5], device.identity)
        end
      end
      pruned = pruned + 1
    end
  end
end
expire_session(ttl)
return pruned
`;

export const ADD_PARTICIPANT_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
redis.call('HSET', KEYS[3], ARGV[2], ARGV[3])
redis.call('HSET', KEYS[2], 'ended', '0', 'purgeAt', '')
expire_session(ttl)
return 1
`;

export const REMOVE_PARTICIPANT_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
local needle = ARGV[2]
local parts = redis.call('HGETALL', KEYS[3])
local removedId = nil
for i = 1, #parts, 2 do
  local id = parts[i]
  local participant = cjson.decode(parts[i + 1])
  if id == needle or participant.identity == needle or participant.userId == needle then
    removedId = id
    break
  end
end
if not removedId then
  expire_session(ttl)
  return false
end
redis.call('HDEL', KEYS[3], removedId)
redis.call('HDEL', KEYS[7], removedId)

local editors = cjson.decode(redis.call('HGET', KEYS[2], 'liveDocEditors') or '[]')
local nextEditors = {}
for _, id in ipairs(as_array(editors)) do
  if id ~= removedId then table.insert(nextEditors, id) end
end
redis.call('HSET', KEYS[2], 'liveDocEditors', encode_array(nextEditors))

local liveReqs = cjson.decode(redis.call('HGET', KEYS[2], 'liveDocWriteRequests') or '[]')
local nextLiveReqs = {}
for _, req in ipairs(as_array(liveReqs)) do
  if req.participantId ~= removedId then table.insert(nextLiveReqs, req) end
end
redis.call('HSET', KEYS[2], 'liveDocWriteRequests', encode_array(nextLiveReqs))

local editorId = redis.call('HGET', KEYS[2], 'whiteboardEditorId')
if editorId == removedId then
  redis.call('HSET', KEYS[2], 'whiteboardEditorId', '')
end

local wbReqs = cjson.decode(redis.call('HGET', KEYS[2], 'whiteboardWriteRequests') or '[]')
local nextWbReqs = {}
for _, req in ipairs(as_array(wbReqs)) do
  if req.participantId ~= removedId then table.insert(nextWbReqs, req) end
end
redis.call('HSET', KEYS[2], 'whiteboardWriteRequests', encode_array(nextWbReqs))

local muted = cjson.decode(redis.call('HGET', KEYS[9], 'mutedByHost') or '[]')
local nextMuted = {}
for _, id in ipairs(as_array(muted)) do
  if id ~= removedId then table.insert(nextMuted, id) end
end
redis.call('HSET', KEYS[9], 'mutedByHost', encode_array(nextMuted))
expire_session(ttl)
return removedId
`;

export const APPEND_CHAT_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
redis.call('RPUSH', KEYS[8], ARGV[3])
redis.call('LTRIM', KEYS[8], -limit, -1)
expire_session(ttl)
return redis.call('LRANGE', KEYS[8], 0, -1)
`;

export const SET_HAND_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
local participantId = ARGV[2]
local raised = ARGV[3]
if raised == '1' then
  local hands = redis.call('HGETALL', KEYS[7])
  local max = 0
  for i = 2, #hands, 2 do
    local n = tonumber(hands[i]) or 0
    if n > max then max = n end
  end
  redis.call('HSET', KEYS[7], participantId, tostring(max + 1))
else
  redis.call('HDEL', KEYS[7], participantId)
end
expire_session(ttl)
return redis.call('HGETALL', KEYS[7])
`;

export const CLEAR_HANDS_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
redis.call('DEL', KEYS[7])
expire_session(ttl)
return 1
`;

export const HSET_WAITING_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
redis.call('HSET', KEYS[6], ARGV[2], ARGV[3])
expire_session(ttl)
return 1
`;

export const REDEEM_WAITING_TICKET_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
local ticketId = ARGV[2]
local caller = ARGV[3]
local nowIso = ARGV[4]
local nowMs = tonumber(ARGV[5])
local windowMs = tonumber(ARGV[6])
local raw = redis.call('HGET', KEYS[6], ticketId)
if not raw then
  return {'missing'}
end
local ticket = cjson.decode(raw)
local status = tostring(ticket.status or '')
if status == 'admitted' then
  ticket.status = 'redeemed'
  ticket.redeemedAt = nowIso
  ticket.redeemedAtMs = nowMs
  ticket.redeemCaller = caller
  redis.call('HSET', KEYS[6], ticketId, cjson.encode(ticket))
  expire_session(ttl)
  return {'claimed', cjson.encode(ticket)}
end
if status == 'redeemed' then
  local redeemedAt = ticket.redeemedAt
  local redeemedMs = 0
  if redeemedAt and redeemedAt ~= cjson.null then
    -- redeemedAt is ISO; caller window is enforced in the service with nowMs
    redeemedMs = tonumber(ticket.redeemedAtMs or 0) or 0
  end
  if tostring(ticket.redeemCaller or '') == caller and redeemedMs > 0 and (nowMs - redeemedMs) <= windowMs then
    expire_session(ttl)
    return {'replay', raw}
  end
  return {'taken'}
end
return {'invalid', status}
`;

export const PATCH_META_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
for i = 2, #ARGV, 2 do
  redis.call('HSET', KEYS[2], ARGV[i], ARGV[i + 1])
end
expire_session(ttl)
return 1
`;

export const PATCH_MODERATION_LUA = `
${LUA_HELPERS}
local ttl = tonumber(ARGV[1])
for i = 2, #ARGV, 2 do
  redis.call('HSET', KEYS[9], ARGV[i], ARGV[i + 1])
end
expire_session(ttl)
return 1
`;
