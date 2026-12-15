/**
 * Atomically checks available stock, prevents duplicate active reservation for
 * the same user & product, decrements stock, sets a 5-minute TTL reservation key,
 * and records the expiry timestamp in a sorted set for background release.
 *
 * Return codes:
 *   { 1, remainingStock }  -> Reserved successfully
 *   { -1, 0 }              -> Product stock not initialized in Redis
 *   { -2, currentStock }   -> Out of stock / insufficient stock
 *   { -3, currentStock }   -> User already has an active reservation
 *   { -4, 0 }              -> Invalid quantity or stock value
 */
export const RESERVE_STOCK_LUA = `
local stockVal = redis.call('GET', KEYS[1])
if not stockVal then
    return {-1, 0}
end

if redis.call('EXISTS', KEYS[2]) == 1 then
    return {-3, tonumber(stockVal) or 0}
end

local currentStock = tonumber(stockVal)
local requestedQty = tonumber(ARGV[1])
if not currentStock or not requestedQty or requestedQty <= 0 then
    return {-4, 0}
end

if currentStock < requestedQty then
    return {-2, currentStock}
end

local remaining = redis.call('DECRBY', KEYS[1], requestedQty)
redis.call('SET', KEYS[2], ARGV[4], 'EX', tonumber(ARGV[2]))
redis.call('ZADD', KEYS[3], tonumber(ARGV[3]), ARGV[5])
return {1, remaining}
`;

/**
 * Atomically releases a reservation back to available stock using ZREM as an
 * idempotency guard so concurrent workers cannot double-increment stock.
 *
 * Returns:
 *   1 -> Released and stock restored
 *   0 -> Already released or finalized
 */
export const RELEASE_RESERVATION_LUA = `
local removed = redis.call('ZREM', KEYS[3], ARGV[2])
if removed == 0 then
    return 0
end

local activeVal = redis.call('GET', KEYS[2])
if activeVal and string.find(activeVal, ARGV[3], 1, true) then
    redis.call('DEL', KEYS[2])
end

if redis.call('EXISTS', KEYS[1]) == 1 then
    redis.call('INCRBY', KEYS[1], tonumber(ARGV[1]))
end

return 1
`;

/**
 * Atomically finalizes a confirmed reservation on successful checkout:
 * removes the active user reservation key and expiry ZSET entry WITHOUT
 * returning stock to the available counter (since the units are now sold).
 */
export const FINALIZE_RESERVATION_LUA = `
local activeVal = redis.call('GET', KEYS[1])
if activeVal and string.find(activeVal, ARGV[2], 1, true) then
    redis.call('DEL', KEYS[1])
end

if ARGV[1] ~= '' then
    return redis.call('ZREM', KEYS[2], ARGV[1])
end

return 0
`;
