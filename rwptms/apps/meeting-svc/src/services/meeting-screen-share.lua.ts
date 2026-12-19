export const CLAIM_PRESENTER_LUA = `
local current = redis.call('GET', KEYS[1])
local identity = ARGV[1]
local allowTakeover = ARGV[2]
local isModerator = ARGV[3]
local ttl = tonumber(ARGV[4])
if (not current) or current == false or current == '' then
  redis.call('SET', KEYS[1], identity, 'EX', ttl)
  return {'claimed', identity, ''}
end
if current == identity then
  redis.call('EXPIRE', KEYS[1], ttl)
  return {'claimed', identity, ''}
end
if isModerator == '1' and allowTakeover == '1' then
  redis.call('SET', KEYS[1], identity, 'EX', ttl)
  return {'takeover', identity, current}
end
return {'busy', current, current}
`;

export const RELEASE_PRESENTER_LUA = `
local current = redis.call('GET', KEYS[1])
local identity = ARGV[1]
local force = ARGV[2]
if (not current) or current == false or current == '' then
  return {'empty', ''}
end
if force == '1' or current == identity then
  redis.call('DEL', KEYS[1])
  return {'released', current}
end
return {'denied', current}
`;
