Verdict: Frontend bug (high confidence)
A disabled message input is UI state. The backend does not control whether the compose box is enabled — it only exposes APIs. The symptoms match a missing or incomplete frontend initialization step for new DMs.

Why this points to the frontend
1. Existing chats work; only “Search & Add → new user” fails
That pattern usually means:

Existing DMs already have a channelId from GET /v1/channels
The search flow opens a preview with only peerUserId / user profile, but never sets channelId
The compose box is likely gated on something like !!selectedChannelId → stays disabled
2. Backend already supports “start new DM”
Documented flow in FRONTEND_COMMUNICATION.md:

Search users → GET /v1/users/org-peers?search=&limit=
Get or create DM → GET /v1/channels/dm/{selectedUserId}
Send message → POST /v1/channels/{channelId}/messages
The get-or-create endpoint exists and works:


channel.controller.ts
Lines 402-419
  @Get('dm/:targetUserId')
  @ApiOperation({ summary: 'Get or create a DM channel with another user' })
  async getDm(
    @CurrentUser() user: IAuthUser,
    @Param('targetUserId') targetUserId: string,
    ...
  ) {
    const data = await firstValueFrom(
      this.commClient.send(NATS_PATTERNS.COMM.CHANNEL_GET_DM, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId,
      }),
    );
Backend creates the DM with isReadonly: false and both users as members — messaging is allowed.

3. Backend only disables posting for readonly channels
Readonly applies to #announcements (and similar), not DMs:


channel.service.ts
Lines 278-300
  async getOrCreateDM(...) {
    ...
    const channel = await this.channelRepo.save(
      this.channelRepo.create({
        ...
        type: 'direct',
        isReadonly: false,
So a new DM from the API is writable. A disabled input before any API call is almost certainly frontend logic.

Likely frontend bug
After Search & Add, the UI probably:

Shows the selected user’s name/avatar
Does not call GET /v1/channels/dm/{userId}
Does not set activeChannelId in state
Leaves the input disabled until a real channel exists
Expected fix (frontend):

// On user select from Search & Add
const { data: channel } = await api.get(`/v1/channels/dm/${selectedUserId}`);
setActiveChannel(channel);           // must include channel.id
socket.emit('channel:join', { channelId: channel.id });
setComposeEnabled(true);             // or derive from channel.id + !channel.isReadonly
Also add the new DM to the sidebar list if it wasn’t there before.

How to confirm in 2 minutes
Browser DevTools → Network when reproducing:

Request	If missing	Meaning
GET /v1/users/org-peers?search=...
—
Search step
GET /v1/channels/dm/{userId}
Not called
Frontend bug — DM never created
GET /v1/channels/dm/{userId} returns 200 with data.id
Called but input still disabled
Frontend bug — state not updated
GET /v1/channels/dm/{userId} returns 4xx/5xx
Error response
Investigate backend (less common)
curl smoke test (replace token and user id):

# 1) Search peers
curl -sS "http://127.0.0.1:3000/v1/users/org-peers?search=john&limit=5" \
  -H "Authorization: Bearer $TOKEN"
# 2) Get or create DM (this is what Search & Add must call)
curl -sS "http://127.0.0.1:3000/v1/channels/dm/TARGET_USER_ID" \
  -H "Authorization: Bearer $TOKEN"
# 3) Send first message (should work on new DM)
curl -sS -X POST "http://127.0.0.1:3000/v1/channels/CHANNEL_ID_FROM_STEP_2/messages" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content":"Hello"}'
If steps 2–3 succeed via curl/Postman but the portal input stays disabled → 100% frontend.

Summary for the bug tracker
Field	Value
Owner
Frontend (Communication module)
Root cause (likely)
Search & Add opens UI without calling GET /v1/channels/dm/:userId and without setting channelId
Backend action
None required (APIs exist and are documented)
FE fix
On user select → call DM get-or-create → set active channel → enable compose → optional channel:join
