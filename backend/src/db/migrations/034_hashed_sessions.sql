-- Sessions are now stored as an HMAC of the cookie value. Existing plaintext sessions can't be
-- converted in SQL, so everyone signs in again once.
DELETE FROM sessions;
