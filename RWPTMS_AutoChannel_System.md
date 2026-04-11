

## RWPTMS
Auto-Channel Communication System
## Everyone Connected — Automatically
What it doesEvery org member is automatically added to the right channels — no setup needed
Channels#general (all) · #announcements · #team-{name} (per team) · voice rooms
Text chatSocket.io — real-time, persistent messages, reactions, threads, @mentions
Voice & VideoLivekit (self-hosted, free, Apache 2.0) — HD audio, video, screen share
Auto-joinNATS events: org.created → #general; team.created → #team-name
Backendcomm-svc (port 3012) · PostgreSQL rwptms_comm · Redis pub/sub
FrontendReact web portal + Flutter mobile — same channels everywhere
Zero configuration for employees or managers — channels are created and populated automatically
when organizations and teams are set up.

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 2RWPTMS Auto-Channel SystemConfidential
Table of Contents
## 1. The Problem This Solves
## 2. The Big Picture — How Everything Connects
## 3. Channel Types — Every Channel Explained
- Auto-Creation Rules — Every Trigger & What Happens
## 5. Text Chat — How Messages Work
## 6. Voice Rooms — How Calls Work
## 7. Who Can See What — Complete Permissions
- Notifications — Who Gets Notified for What
## 9. Database Schema — Every Table
- WebSocket Events — Real-Time Wiring
- HTTP API — Every Endpoint
## 12. Cursor Task Prompts — Build Everything

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 3RWPTMS Auto-Channel SystemConfidential
## 1. The Problem This Solves
Right now, when a new employee joins your organization or a new team is created, someone has to
manually create a group on WhatsApp or Slack, add everyone, and share the link. People miss the
invite. Some use the wrong app. Managers create Zoom links for every call. Information is scattered.
What happens today (the problem)
- Manager creates team → then manually creates WhatsApp group → adds members one by one
- New employee joins → manager forgets to add them to the group
- Need a voice call → manager creates Zoom link → shares it → people miss it
- Important announcement → sent on WhatsApp + email + Slack → some people miss one
channel
- Team has 3 communication apps open at the same time — chaos
What RWPTMS auto-channels does (the solution)
- New organization registered → #general and #announcements channels created INSTANTLY
- All existing members added to #general automatically
- New team 'Backend' created → #team-backend channel created INSTANTLY
- All backend team members added to #team-backend automatically
- New member joins backend team → added to #team-backend automatically
- Voice room button in any channel → everyone in that channel can join with one tap
- Zero setup required from anyone — it just works

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 4RWPTMS Auto-Channel SystemConfidential
## 2. The Big Picture — How Everything
## Connects
The  system  works  through  a  chain  of  automatic  events.  Every  time  something  happens  in  the
organization  (a  team  is  created,  a  member  joins),  NATS  publishes  an  event.  The  comm-svc
microservice listens to these events and automatically creates or updates channels.
## 2.1 The Automatic Event Chain
StepWhat happensWho triggers itResult
1Organization registers in RWPTMSSuper admin or signup flow#general + #announcements channels created. All current members added.
2New team is created (e.g. 'Backend Team')Org admin in admin panel#team-backend channel created. All team members added. All managers added.
3Employee joins a teamManager in team managementEmployee added to #team-backend. Welcome system message sent.
4Employee removed from teamManager in team managementEmployee removed from #team-backend. Message history preserved.
5Team is renamed (e.g. to 'API Team')Admin in settings#team-backend channel renamed to #team-api. Slug updated.
6Team is deletedAdmin in settings#team-backend archived (not deleted). History preserved. Members removed.
7New employee joins orgAdmin creates accountEmployee added to #general automatically. Not added to team channels yet (until team assigned).
8Employee deactivated / leaves orgAdmin deactivates accountRemoved from ALL channels. Marked inactive in member tables.
9Anyone creates a voice room in a channelAny channel memberVoice room appears in channel. All channel members see join button. Can join with one tap.
10Manager posts in #announcementsManager/admin onlyAll org members see the message. Push notification sent to all.
2.2 System Architecture — What Talks to What
The comm-svc microservice is the brain. It listens to NATS events from other services and manages
all  channels.  The  ws-gateway  broadcasts  real-time  events  to  connected  web  and  mobile  clients.
Livekit handles all voice and video — comm-svc just generates tokens and Livekit does the rest.
ComponentRolePortTech
comm-svcCreates/manages channels and messages. Listens to NATS events.3012NestJS
ws-gatewayBroadcasts real-time events to web + mobile clients via Socket.io.3011NestJS + Socket.io
livekitHandles all voice/video WebRTC streaming — audio, video, screen share.7880Go (Docker)
rwptms_commPostgreSQL database — stores all channels, members, messages.5443PostgreSQL 15
RedisPub/sub for NATS fanout. Online status. Heartbeats.6379Redis 7
MinIOStores file/image attachments sent in channels.9000MinIO
notif-svcSends push notifications (FCM) when new messages or events happen.3009NestJS

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 5RWPTMS Auto-Channel SystemConfidential
## 3. Channel Types — Every Channel Explained
There are exactly 5 types of channels. Two are auto-created for every organization the moment it
registers. One is auto-created for every team. Two are created manually. Every channel can have
voice rooms inside it.
## #
## General Channel
## #general
## Scope:
Entire organization — every
single member
Who joins:
Every member of the
organization (employees,
managers, admins)
Creation:AUTO
## Permission
s:
## READ-WRITE
Text:YESVoice:YES
Video:YES
The  #general  channel  is  the  organization's  town  square.  Every  person  who  joins  the  org  is
automatically  added  to  #general.  Nobody  can  be  removed  from  #general  while  they  are  an  active
member.  It  cannot  be  archived  or  deleted  by  anyone.  Everyone  can  send  messages  and  react.
Anyone can create a voice room inside it — perfect for company-wide standups or all-hands calls.
## !
## Announcements Channel
## #announcements
## Scope:
Entire organization — every
single member
Who joins:
Every org member can READ.
Only admins and managers can
## WRITE.
Creation:AUTO
## Permission
s:
## READ-ONLY
Text:YESVoice:NO
Video:NO
The #announcements channel is for important messages that everyone must see. Only managers
and  admins  can  post.  Employees  can  read  and  react  with  emoji  but  cannot  post  text  replies
(keeping it clean). When a message is posted here, a push notification is sent to every org member.
Voice rooms can be created for broadcast-style audio announcements.

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 6RWPTMS Auto-Channel SystemConfidential
## #
## Team Channel
## #team-{name}
## Scope:
One specific team only
Who joins:
All members of that team + all
managers and admins
Creation:AUTO
## Permission
s:
## READ-WRITE
Text:YESVoice:YES
Video:YES
Every   team   gets   its   own   channel,   automatically.   When   the   'Backend'   team   is   created,
#team-backend  is  created  instantly.  Every  backend  team  member  is  added.  Every  manager  is
added. If someone joins the backend team later, they are added to #team-backend automatically. If
they  leave  the  team,  they  are  removed.  The  channel  name  updates  automatically  if  the  team  is
renamed.
## +
## Custom Channel
## #custom-{name}
## Scope:
Defined by the admin/manager
who creates it
Who joins:
Only members explicitly invited
by the creator
Creation:MANUAL
## Permission
s:
## READ-WRITE
Text:YESVoice:YES
Video:YES
Managers can create custom channels for specific projects, topics, or groups that don't map exactly
to  a  team.  For  example:  #project-mobile-app,  #design-review,  #egypt-office.  Members  are  invited
manually. The manager who creates it is the owner and can add/remove members.
## D
## M
## Direct Message
DM:{user1}-{user2}
## Scope:
Exactly two users
Who joins:
Only the two participants — no
one else can see or join
Creation:MANUAL
## Permission
s:
## READ-WRITE
Text:YESVoice:YES
Video:YES
Direct messages are private 1-on-1 conversations. Created automatically when one user sends the
first message to another. The DM channel ID is deterministic: sorted(userId1, userId2) joined with '-',
so there is always exactly one DM per pair, no matter who initiates.

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 7RWPTMS Auto-Channel SystemConfidential
- Auto-Creation Rules — Every Trigger &
## What Happens
The comm-svc microservice listens to NATS events published by other services. Every event below
triggers  automatic  channel  creation  or  membership  changes.  No  human  action  is  needed.  The
system does it all.
NATS: org.registered
Trigger: New organization created in user-svc
Who is notified / added: All org admins added as members
Channel action: Create #general (type=general, is_readonly=false) + #announcements
(type=general, is_readonly=true). Add all existing org members to #general. Add admins to
#announcements as writers.
@EventPattern('org.registered') async onOrgCreated(event: {orgId, adminUserId,
memberIds}) { const general = await channelSvc.create({ orgId, name:'general',
type:'general' }); const announce = await channelSvc.create({ orgId,
name:'announcements', isReadonly:true }); for (const uid of event.memberIds) await
channelSvc.addMember(general.id, uid); await channelSvc.addMember(announce.id,
event.adminUserId, 'owner'); }
NATS: team.created
Trigger: New team created in user-svc
Who is notified / added: All team members + all org managers
Channel action: Create #team-{teamNameSlug} channel (type=team, teamId=event.teamId). Add
all team member IDs. Add all manager IDs. Post system message: 'Welcome to #team-{name}! This
channel was created automatically for your team.'
@EventPattern('team.created') async onTeamCreated(event: {teamId, teamName, orgId,
memberIds}) { const slug = slugify(event.teamName); // 'Backend Team' →
'team-backend-team' const ch = await channelSvc.create({ orgId, name:`team-${slug}`,
type:'team', teamId }); for (const uid of event.memberIds) await
channelSvc.addMember(ch.id, uid); const managers = await
userSvc.getOrgManagers(orgId); for (const mgr of managers) await
channelSvc.addMember(ch.id, mgr.id, 'manager'); await msgSvc.sendSystem(ch.id,
`Welcome to #team-${slug}!`); }
NATS: team.member_added
Trigger: Employee added to a team
Who is notified / added: The newly added employee
Channel action: Find the team's channel by teamId. Add the employee as a member. Post system
message in channel: '@{name} joined the team'. Send push notification to the employee: 'You have
been added to #team-{name}'.
@EventPattern('team.member_added') async onMemberAdded(event: {teamId, userId, orgId})
{ const ch = await channelRepo.findOne({ where: { teamId: event.teamId } }); await
channelSvc.addMember(ch.id, event.userId); const user = await
userSvc.getUser(event.userId); await msgSvc.sendSystem(ch.id, `@${user.fullName}
joined the team.`); await notifSvc.push(event.userId, `You joined #${ch.name}`); }

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 8RWPTMS Auto-Channel SystemConfidential
NATS: team.member_removed
Trigger: Employee removed from a team
Who is notified / added: The removed employee
Channel action: Find the team's channel by teamId. Remove the employee from
channel_members. Post system message: '@{name} left the team'. Message history is preserved —
the employee can no longer see the channel but their past messages remain for the team.
@EventPattern('team.member_removed') async onMemberRemoved(event: {teamId, userId}) {
const ch = await channelRepo.findOne({ where: { teamId: event.teamId } }); await
channelSvc.removeMember(ch.id, event.userId); const user = await
userSvc.getUser(event.userId); await msgSvc.sendSystem(ch.id, `@${user.fullName} left
the team.`); }
NATS: team.renamed
Trigger: Team name changed by admin
Who is notified / added: All team channel members
Channel action: Find the team's channel by teamId. Update channel name and slug. Post system
message: 'Channel renamed from #old-name to #new-name'. Emit 'channel:updated' WebSocket
event to all members so their sidebar updates instantly.
@EventPattern('team.renamed') async onTeamRenamed(event: {teamId, oldName, newName}) {
const ch = await channelRepo.findOne({ where: { teamId: event.teamId } }); const
newSlug = `team-${slugify(event.newName)}`; await channelRepo.update(ch.id, { name:
newSlug, slug: newSlug }); await msgSvc.sendSystem(ch.id, `Channel renamed to
#${newSlug}`); wsGateway.emit(`org:${ch.orgId}`, 'channel:updated', { channelId:
ch.id, name: newSlug }); }
NATS: team.deleted
Trigger: Team deleted by admin
Who is notified / added: All former team members
Channel action: Find the team's channel. Set is_archived=true, ended_at=now(). Remove all
members from channel_members. Channel and all its messages are preserved in archived state for
audit. Emit 'channel:archived' WebSocket event — sidebar removes the channel.
@EventPattern('team.deleted') async onTeamDeleted(event: {teamId, orgId}) { const ch =
await channelRepo.findOne({ where: { teamId: event.teamId } }); await
channelRepo.update(ch.id, { isArchived: true, endedAt: new Date() }); await
channelMemberRepo.delete({ channelId: ch.id }); wsGateway.emit(`org:${orgId}`,
'channel:archived', { channelId: ch.id }); }

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 9RWPTMS Auto-Channel SystemConfidential
NATS: user.registered (new
employee in org)
Trigger: Admin creates a new employee account
Who is notified / added: The new employee
Channel action: Add the employee to the #general channel for their organization. Post system
message in #general: 'Welcome @{name} to the team!'. Do NOT add to team channels yet — that
happens when manager assigns them to a team.
@EventPattern('user.registered') async onUserRegistered(event: {userId, orgId}) {
const general = await channelRepo.findOne({ where: { orgId, type: 'general', name:
'general' } }); await channelSvc.addMember(general.id, event.userId); const user =
await userSvc.getUser(event.userId); await msgSvc.sendSystem(general.id, `Welcome
@${user.fullName} to the team!`); }
NATS: user.deactivated
Trigger: Admin deactivates an employee account
Who is notified / added: No notification (account is deactivated)
Channel action: Remove the employee from ALL channel_members rows for their org. Their
messages are preserved (soft history). Emit 'user:deactivated' to all channels they were in — clients
update member lists.
@EventPattern('user.deactivated') async onUserDeactivated(event: {userId, orgId}) {
const memberships = await channelMemberRepo.find({ where: { userId: event.userId } });
const channelIds = memberships.map(m => m.channelId); await channelMemberRepo.delete({
userId: event.userId }); for (const cId of channelIds) {
wsGateway.emit(`channel:${cId}`, 'member:removed', { userId: event.userId }); } }

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 10RWPTMS Auto-Channel SystemConfidential
## 5. Text Chat — How Messages Work
Text messaging uses Socket.io for real-time delivery and PostgreSQL for persistent storage. Every
message  is  stored.  Users  who  are  offline  receive  their  messages  when  they  come  back  online  —
they load from the database, not from a volatile buffer.
5.1 Message Lifecycle — Step by Step
StepWhat happensTechnologyWho is involved
1 — User typesUser types in message input on web or mobile appReact / FlutterSender
2 — User sendsClient emits typing:stop to ws-gateway. Then calls POST /channels/:id/messages via REST API.Dio (mobile) / Axios (web)Sender
3 — API validatesGateway checks JWT, confirms user is a member of the channel, validates content not empty.NestJS Gateway + RBACSystem
4 — Save to databasecomm-svc inserts message into messages table. Returns message with id and timestamps.TypeORM + PostgreSQLSystem
5 — NATS fanoutcomm-svc publishes 'comm.message.sent' event to NATS.NATSSystem
6 — ws-gateway receivesws-gateway @EventPattern('comm.message.sent') broadcasts 'message:new' to all Socket.io clients in channel:{channelId} room.Socket.ioSystem
7 — Recipients receiveAll clients subscribed to that channel room receive the message instantly and append it to their list.Socket.io clientAll channel members online
8 — Offline recipientsUsers who are offline miss the Socket.io event. When they open the app, they call GET /channels/:id/messages?cursor= and load missed messages.REST API + PostgreSQLOffline members on reconnect
9 — Push notificationnotif-svc sends FCM push to members who are not in the channel room currently (mobile/offline).Firebase FCMMobile users
## 5.2 Message Features
FeatureDescriptionHow it works
Send textPlain text or markdown-formatted messagesContent stored as text in messages.content. Markdown rendered client-side.
Send image/fileAttach files up to 10MB per messagePOST /messages/upload → MinIO storage → URL stored in message_attachments table.
Emoji reactionsLong press or hover → emoji picker → react with any emojiPATCH /messages/:id/reactions {emoji}. Stored in messages.reactions JSONB: {'n':['uid1','uid2']}.
Threaded repliesReply to a specific message — creates indented threadmessages.parent_id FK. GET /messages/:id/replies returns thread. Max 1 level deep.
@mentionType @ and pick a channel member — they get notifiedClient shows user picker after @. Mention user IDs stored in messages.mentions UUID[].
Pin messageManager can pin important messages to top of channelPOST /messages/:id/pin. Pinned messages shown in channel header (max 3 visible).
Edit messageAuthor can edit their own message within 24 hoursPUT /messages/:id {content}. is_edited=true. 'edited' label shown on message.
Delete messageAuthor or manager can delete a messagePATCH /messages/:id {isDeleted:true}. Shows 'Message deleted' placeholder. Content removed.
SearchSearch all accessible channels by keywordGET /messages/search?q=keyword. Uses PostgreSQL full-text: to_tsvector + plainto_tsquery.
Load historyScroll up to load older messages — infinite scrollGET /channels/:id/messages?cursor={oldestMessageId}&limit=50. Cursor-based pagination.
Typing indicatorShows '{name} is typing...' to other membersClient emits typing:start Socket.io event. ws-gateway broadcasts to channel. 3s timeout.
Read receiptsUnread count badge on channel in sidebarPOST /channels/:id/read updates channel_members.last_read_at. Unread = messages after that timestamp.

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 11RWPTMS Auto-Channel SystemConfidential
## 6. Voice Rooms — How Calls Work
Voice rooms use Livekit — a free, open-source, self-hosted WebRTC server. Your NestJS backend
only generates access tokens. All audio and video travel directly between participants via Livekit —
your backend never handles media streams. This means voice calls work even if your main server is
busy.
## 6.1 Voice Room Lifecycle
StepWhat happensWho / What
1 — Create roomAny channel member clicks the 'Start Voice Room' button in the channel header.Sender → POST /channels/:id/voice → comm-svc
2 — comm-svc createscomm-svc inserts voice_rooms record. Generates unique Livekit room name: rwptms-{orgId}-{uuid}.comm-svc → PostgreSQL
3 — Notify channelcomm-svc publishes 'comm.voice.room_created' NATS event → ws-gateway broadcasts 'voice:room_created' to channel Socket.io room.NATS → ws-gateway → all channel members
4 — Banner appearsAll clients in the channel see a 'Voice Room Active — {creatorName} is in here' banner in the channel.Web (React) + Mobile (Flutter)
5 — User joinsUser taps 'Join'. Client calls POST /voice/:roomId/join. comm-svc generates Livekit AccessToken with roomJoin grant.Client → comm-svc → Livekit SDK
6 — Media connectsClient receives {livekitToken, livekitWsUrl}. Uses Livekit client SDK to connect directly to Livekit server. Audio/video flows via Livekit.Livekit client SDK ↔ Livekit server
7 — Others see joincomm-svc inserts voice_participants row. Emits 'comm.voice.user_joined' → ws-gateway → 'voice:user_joined' to channel.Socket.io
8 — Leave roomUser clicks 'Hang Up'. Client calls POST /voice/:roomId/leave. voice_participants.left_at set.Client → comm-svc
9 — Auto-endIf 0 participants remain for 30 seconds, room auto-ends. Livekit webhook fires 'room_finished'. comm-svc sets voice_rooms.is_active=false.Livekit webhook → comm-svc
10 — Force endManager can click 'End Room For Everyone'. comm-svc calls Livekit REST API to delete the room. All participants disconnected.Manager → comm-svc → Livekit API
## 6.2 Voice Room Features
FeatureAvailableWho Can UseNotes
Audio (voice)YESAll membersHD audio via Livekit Opus codec
VideoYESAll members720p default, 1080p max. Off by default.
Screen shareYESAll membersDesktop: full screen or window. Mobile: screen share permission needed.
Mute selfYESAll membersClient-side mute. Still connected.
Mute othersYESManagers onlyLivekit canPublishData grant. Manager sends mute command.
See participantsYESAll membersParticipant list shows: name, mute status, video on/off, speaking indicator.
Speaking indicatorYESAutoLivekit audio level events. Green ring on active speaker's avatar.
RecordingYESManagers onlyLivekit Egress API. Saves to MinIO. Download link in channel after.
Multiple roomsYESAny memberA channel can have multiple voice rooms simultaneously.
Invite linkYESAll membersShare voice room link → opens app at VoiceRoomScreen.
Room capacity50 maxAdmin configConfigurable per org. Livekit handles 1000+ technically.
Mobile call supportYESAll membersFlutter livekit_client SDK. PiP (picture-in-picture) on iOS.

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 12RWPTMS Auto-Channel SystemConfidential
## 6.3 Livekit Token Generation — Exact Code
// apps/comm-svc/src/services/voice.service.ts import { AccessToken,
RoomServiceClient } from '@livekit/livekit-server-sdk'; async joinRoom(roomId:
string, userId: string, userName: string, role: string) { const room = await
this.voiceRoomRepo.findOne({ where: { id: roomId, isActive: true } }); if (!room)
throw new RpcException('ROOM_NOT_FOUND_OR_ENDED'); const at = new AccessToken(
process.env.LIVEKIT_API_KEY, // from .env process.env.LIVEKIT_API_SECRET, // from
.env { identity: userId, name: userName, ttl: '4h' } ); at.addGrant({ room:
room.livekitRoom, roomJoin: true, canPublish: true, // can send audio/video
canSubscribe: true, // can receive audio/video canPublishData: role === 'manager',
// managers can mute others }); await this.participantRepo.save({ roomId: room.id,
userId, joinedAt: new Date() }); this.natsClient.emit('comm.voice.user_joined', {
roomId, userId, channelId: room.channelId }); return { livekitToken: await
at.toJwt(), livekitWsUrl: process.env.LIVEKIT_WS_URL, // wss://your-domain:7881 };
## }

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 13RWPTMS Auto-Channel SystemConfidential
## 7. Who Can See What — Complete
## Permissions
ActionEmployeeManagerOrg AdminSuper Admin
See #generalYESYESYESYES
Post in #generalYESYESYESYES
See #announcementsYES (read)YES (write)YES (write)YES (write)
Post in #announcementsNOYESYESYES
See #team-{own team}YESYES (all teams)YES (all)YES (all)
Post in #team-{own team}YESYESYESYES
See #team-{other team}NOYESYESYES
Create custom channelNOYESYESYES
Add member to channelNOYESYESYES
Remove member from channelNOYESYESYES
Archive/delete channelNONOYESYES
Start voice roomYESYESYESYES
End voice room (force all out)NOYESYESYES
Mute other participantsNOYESYESYES
Record a voice roomNOYESYESYES
Edit own messageYES (24h)YES (24h)YES (anytime)YES (anytime)
Delete own messageYESYESYESYES
Delete any messageNOYES (in their team ch)YES (org)YES (all)
Pin messageNOYESYESYES
Search messagesYES (own channels)YES (team channels)YES (org)YES (all)
Send direct messageYES (within org)YESYESYES
Upload file attachmentYES (10MB)YES (50MB)YES (50MB)YES (100MB)

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 14RWPTMS Auto-Channel SystemConfidential
- Notifications — Who Gets Notified for What
EventIn-App BannerFCM Push (mobile)Who
New message in #general (you not open)YESNO (too noisy)All org members
New message in #team-{name} (you not open)YESNO (too noisy)Team members
New message in #announcementsYESYES — alwaysALL org members
@mention in any channelYESYESMentioned user only
@mention in DMYESYESThe other person
New DM received (channel not open)YESYESRecipient only
Voice room created in your channelYES (join banner)YESAll channel members
Voice call invite (DM)YESYES (call-style)Recipient only
Team channel created for your teamYESYESNew team members
You added to new channelYESYESAdded user only
You removed from channelYESYESRemoved user only
Message pinned in your channelYESNOAll channel members
File shared in channel (you not open)YESNOChannel members
Voice room ended (you were in it)YESNOFormer participants
Notification rules — the logic behind the table
- In-app banner: shown when the user is online but NOT currently viewing that channel
- FCM push: only sent when user is mobile/offline — not spamming desktop users
- #announcements always sends push — these are important by design
- @mentions always send push — direct personal notification
- DMs always send push — private direct communication
- Voice room invites send push — time-sensitive, need to act now
- General channel messages: NO push — too noisy for whole org, in-app only
- Team channel messages: NO push — team will see when they open app
- User can mute any channel: muted channels send neither banner nor push

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 15RWPTMS Auto-Channel SystemConfidential
## 9. Database Schema — Every Table
Database: rwptms_comm — PostgreSQL port 5443. Owned entirely by comm-svc. No other service
reads or writes these tables directly.
9.1 channels
CREATE TYPE channel_type AS ENUM ('general', 'team', 'direct', 'custom'); CREATE
TABLE channels ( id UUID PRIMARY KEY DEFAULT gen_random_uuid(), organization_id
UUID NOT NULL, -- which org this channel belongs to team_id UUID, -- NULL for
general/custom/DM. teamId for team channels. name VARCHAR(80) NOT NULL, -- display
name: 'general', 'team-backend', 'project-alpha' slug VARCHAR(80) NOT NULL, --
URL-safe version: 'general', 'team-backend' type channel_type NOT NULL, --
'general' | 'team' | 'direct' | 'custom' description TEXT, -- optional channel
description/purpose is_readonly BOOLEAN DEFAULT false, -- true for #announcements
(employees cannot post) is_archived BOOLEAN DEFAULT false, -- true when team
deleted or admin archives created_by UUID NOT NULL, -- userId who created (or system
UUID for auto-created) created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ
DEFAULT now(), ended_at TIMESTAMPTZ, -- set when archived UNIQUE(organization_id,
slug) -- no two channels with same slug in same org ); CREATE INDEX idx_channels_org
ON channels(organization_id, is_archived); CREATE INDEX idx_channels_team ON
channels(team_id) WHERE team_id IS NOT NULL;
9.2 channel_members
CREATE TABLE channel_members ( id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE, user_id UUID
NOT NULL, role VARCHAR(20) DEFAULT 'member', -- 'owner' | 'manager' | 'member'
last_read_at TIMESTAMPTZ DEFAULT now(), -- used for unread count calculation
is_muted BOOLEAN DEFAULT false, -- user muted this channel (no notifications)
joined_at TIMESTAMPTZ DEFAULT now(), UNIQUE(channel_id, user_id) ); CREATE INDEX
idx_ch_members_user ON channel_members(user_id); CREATE INDEX idx_ch_members_ch ON
channel_members(channel_id);
9.3 messages
CREATE TABLE messages ( id UUID PRIMARY KEY DEFAULT gen_random_uuid(), channel_id
UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE, organization_id UUID NOT
NULL, user_id UUID NOT NULL, -- NULL for system messages (auto-join notifications)
content TEXT, -- message text (null if file-only message) content_type VARCHAR(20)
DEFAULT 'text', -- 'text' | 'system' | 'file' parent_id UUID REFERENCES
messages(id), -- for threaded replies (1 level only) is_edited BOOLEAN DEFAULT
false, is_deleted BOOLEAN DEFAULT false, -- soft delete: content cleared, row kept
reactions JSONB DEFAULT '{}', -- {'emoji': ['userId1', 'userId2', ...]} mentions
UUID[] DEFAULT '{}', -- user IDs @mentioned in this message created_at TIMESTAMPTZ
DEFAULT now(), edited_at TIMESTAMPTZ ); CREATE INDEX idx_msg_channel ON
messages(channel_id, created_at DESC); CREATE INDEX idx_msg_parent ON
messages(parent_id) WHERE parent_id IS NOT NULL; CREATE INDEX idx_msg_mentions ON
messages USING GIN(mentions); CREATE INDEX idx_msg_search ON messages USING
GIN(to_tsvector('english', content)) WHERE content IS NOT NULL AND is_deleted =
false;

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 16RWPTMS Auto-Channel SystemConfidential
9.4 message_attachments
CREATE TABLE message_attachments ( id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE, file_name
VARCHAR(255) NOT NULL, file_size BIGINT, -- bytes file_type VARCHAR(100), -- MIME
type: 'image/png', 'application/pdf', etc storage_path VARCHAR(500), -- MinIO path:
'attachments/{orgId}/{uuid}/{filename}' thumbnail VARCHAR(500), -- MinIO path for
image thumbnail (100×100) created_at TIMESTAMPTZ DEFAULT now() );
9.5 voice_rooms and voice_participants
CREATE TABLE voice_rooms ( id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE, name
VARCHAR(80) NOT NULL, -- 'Standup', 'Quick sync', etc livekit_room VARCHAR(120)
UNIQUE, -- Livekit room name: 'rwptms-{orgId}-{uuid}' is_active BOOLEAN DEFAULT
true, -- false when room ends (0 participants + 30s) max_participants INT DEFAULT
50, created_by UUID NOT NULL, created_at TIMESTAMPTZ DEFAULT now(), ended_at
TIMESTAMPTZ -- set when is_active becomes false ); CREATE TABLE voice_participants
( id UUID PRIMARY KEY DEFAULT gen_random_uuid(), room_id UUID NOT NULL REFERENCES
voice_rooms(id) ON DELETE CASCADE, user_id UUID NOT NULL, joined_at TIMESTAMPTZ
DEFAULT now(), left_at TIMESTAMPTZ, -- null if still in room is_muted BOOLEAN
DEFAULT false, is_video BOOLEAN DEFAULT false ); CREATE INDEX idx_voice_active ON
voice_rooms(channel_id) WHERE is_active = true; CREATE INDEX idx_participants ON
voice_participants(room_id, left_at);

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 17RWPTMS Auto-Channel SystemConfidential
- WebSocket Events — Real-Time Wiring
The ws-gateway microservice bridges NATS events from comm-svc to Socket.io clients. Every web
browser  and  mobile  app  connects  to  ws-gateway  via  Socket.io.  When  something  happens,  NATS
carries the event to ws-gateway, which broadcasts it to the correct Socket.io room.
## 10.1 Server → Client Events (broadcasts)
Socket.io EventBroadcast To RoomPayloadWhen
message:newchannel:{channelId}{message, channelId, senderId}New message sent
message:editedchannel:{channelId}{messageId, content, editedAt}Message edited
message:deletedchannel:{channelId}{messageId}Message deleted
message:reactionchannel:{channelId}{messageId, emoji, reactions}Reaction added/removed
user:typingchannel:{channelId}{userId, name, isTyping}Someone typing
mention:newuser:{userId}{message, channelId, fromUser}@mention received
dm:newuser:{userId}{message, fromUserId}DM received
channel:createdorg:{orgId}{channel}New channel created
channel:updatedchannel:{channelId}{channel}Channel renamed/updated
channel:archivedorg:{orgId}{channelId}Channel archived
member:addedchannel:{channelId}{userId, userName, role}Member joins channel
member:removedchannel:{channelId}{userId}Member leaves channel
voice:room_createdchannel:{channelId}{room, createdBy}Voice room started
voice:user_joinedchannel:{channelId}{userId, roomId, userName}Someone joined voice
voice:user_leftchannel:{channelId}{userId, roomId}Someone left voice
voice:room_endedchannel:{channelId}{roomId}Voice room ended
voice:user_mutedchannel:{channelId}{userId, isMuted}Manager muted someone
10.2 Client → Server Events (from browser/app to ws-gateway)
Client EventServer ActionWhen Client Sends It
channel:joinsocket.join(`channel:${channelId}`)User opens a channel — to start receiving its events
channel:leavesocket.leave(`channel:${channelId}`)User navigates away from a channel
typing:startBroadcast user:typing {isTyping:true} to channelUser starts typing in input box
typing:stopBroadcast user:typing {isTyping:false} to channelUser stops typing (3s debounce)
message:readNATS: comm.channel.mark_read → update last_read_atUser scrolls to bottom of channel
10.3 On Connection — Auto-Join All User Channels

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 18RWPTMS Auto-Channel SystemConfidential
// ws-gateway: on socket connection socket.on('connect', async () => { const userId
= socket.data.userId; // set by JWT auth middleware const orgId =
socket.data.orgId; // Join personal room (for DMs and @mentions)
socket.join(`user:${userId}`); // Join org room (for org-wide events:
channel:created, etc) socket.join(`org:${orgId}`); // Load all channels this user
is a member of and join their rooms const channels = await firstValueFrom(
this.commClient.send('comm.channel.list', { userId, orgId }) ); for (const ch of
channels) { socket.join(`channel:${ch.id}`); } });

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 19RWPTMS Auto-Channel SystemConfidential
- HTTP API — Every Endpoint
All endpoints go through the NestJS API Gateway at /api/v1/. JWT Bearer token required. orgId and
userId extracted from token automatically.
## 11.1 Channel Endpoints
MethodEndpointDescriptionAuth Required
GET/channelsList all channels user has access to + unread countsJWT
POST/channelsCreate custom channel (manual)Manager
GET/channels/:idGet channel + members listJWT + member
PUT/channels/:idUpdate name or descriptionManager
DELETE/channels/:idArchive channelAdmin
POST/channels/:id/membersAdd user to channelManager
DELETE/channels/:id/members/:userIdRemove user from channelManager
POST/channels/:id/readMark all messages as read (update last_read_at)JWT
PUT/channels/:id/muteMute/unmute channel for current userJWT
## 11.2 Message Endpoints
MethodEndpointDescriptionAuth
GET/channels/:id/messagesGet messages (cursor pagination, limit=50)JWT + member
POST/channels/:id/messagesSend a text messageJWT + member
POST/channels/:id/messages/uploadUpload file/image attachmentJWT + member
PUT/messages/:idEdit own message (24h limit for employees)JWT + author
DELETE/messages/:idSoft-delete messageJWT + author/mgr
POST/messages/:id/reactionsToggle emoji reactionJWT
POST/messages/:id/pinPin message in channelManager
DELETE/messages/:id/pinUnpin messageManager
GET/channels/:id/pinnedGet pinned messagesJWT + member
GET/messages/searchFull-text search: ?q=keyword&channelId=&limit=JWT
GET/messages/:id/repliesGet threaded replies to a messageJWT + member
## 11.3 Voice Room Endpoints

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 20RWPTMS Auto-Channel SystemConfidential
MethodEndpointDescriptionAuth
POST/channels/:id/voiceCreate voice room in channelJWT + member
GET/channels/:id/voiceGet active voice rooms in channelJWT + member
POST/voice/:roomId/joinGet Livekit token to join roomJWT + member
POST/voice/:roomId/leaveLeave voice roomJWT
DELETE/voice/:roomIdForce end room (disconnect all)Manager
GET/voice/:roomId/participantsList current participantsJWT + member
POST/voice/:roomId/mute/:userIdMute another participantManager
POST/voice/:roomId/record/startStart recording this roomManager
POST/voice/:roomId/record/stopStop recording — saves to MinIOManager
POST/voice/dm/:userIdStart a DM voice callJWT

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 21RWPTMS Auto-Channel SystemConfidential
## 12. Cursor Task Prompts — Build Everything
Paste each task into Cursor (CMD+L). Complete each fully before starting the next. These prompts
assume  the  comm-svc  scaffold  and  database  from  the  original  Communication  System  Spec
already exist.
## CURSOR TASK
## 01
Auto-Channel NATS Event Listeners in comm-svc
In apps/comm-svc/src/comm.controller.ts, implement ALL auto-creation event handlers
from Section 4 of this document. Every handler listed below:
@EventPattern('org.registered') — create #general + #announcements, add all members
@EventPattern('team.created') — create #team-{slug}, add all members + managers, send
welcome system msg
@EventPattern('team.member_added') — addMember to team channel, send system msg, push
notification
@EventPattern('team.member_removed') — removeMember from team channel, send system
msg
@EventPattern('team.renamed') — update channel name + slug, send system msg, emit
channel:updated
@EventPattern('team.deleted') — archive channel, remove all members, emit channel:archived
@EventPattern('user.registered') — add to org's #general channel, send welcome system msg
@EventPattern('user.deactivated') — remove from ALL org channels, emit member:removed to
each channel
Helper function needed: slugify(name: string): string
'Backend Team' → 'team-backend-team' (lowercase, spaces→hyphens, remove special chars)
Must be unique: if slug exists, append '-2', '-3' etc
System message sender: msgSvc.sendSystem(channelId, text)
Creates message with user_id = SYSTEM_USER_UUID (special constant), content_type =
## 'system'
System messages shown with gray italic style in UI — no avatar, just the text

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 22RWPTMS Auto-Channel SystemConfidential
## CURSOR TASK
## 02
Channel & Member Service — Complete CRUD
Build apps/comm-svc/src/services/channel.service.ts with ALL methods:
create(dto: CreateChannelDto): Channel
Validate slug uniqueness in org. Insert into channels table.
Emit 'channel:created' to ws-gateway via NATS after save.
listForUser(userId, orgId): ChannelWithUnread[]
JOIN channels + channel_members WHERE user_id = :userId AND is_archived = false
For each channel: COUNT(messages WHERE created_at > last_read_at) AS unread_count
Return sorted: DMs first, then general, then team channels, then custom
addMember(channelId, userId, role='member'): void
INSERT INTO channel_members (use ON CONFLICT DO NOTHING for idempotency)
After insert: emit NATS 'comm.member.added' → ws-gateway → Socket.io member:added
removeMember(channelId, userId): void
DELETE FROM channel_members WHERE channel_id=:channelId AND user_id=:userId
After delete: emit NATS 'comm.member.removed' → ws-gateway → Socket.io member:removed
markRead(channelId, userId): void
UPDATE channel_members SET last_read_at = now() WHERE channel_id=:cId AND user_id=:uId
archive(channelId): void
UPDATE channels SET is_archived=true, ended_at=now()
DELETE all channel_members for this channel
Emit 'comm.channel.archived' NATS event
getOrCreateDM(userId1, userId2, orgId): Channel
Deterministic slug: 'dm-' + [userId1,userId2].sort().join('-').substring(0,40)
SELECT first — if exists return it. If not, create + add both members.

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 23RWPTMS Auto-Channel SystemConfidential
## CURSOR TASK
## 03
## Message Service — Send, Edit, Delete, React, Search
Build apps/comm-svc/src/services/message.service.ts:
send(dto: SendMessageDto, userId, orgId): Message
Validate: user is channel member + (if is_readonly: user must be manager/admin)
Parse @mentions: extract @{name} patterns → resolve to userIds → populate mentions[]
INSERT into messages table
After save:
- emit 'comm.message.sent' to NATS → ws-gateway → 'message:new' to channel room
- for each mention: emit 'comm.mention.new' → ws-gateway → 'mention:new' to user:{userId}
- emit to notif-svc for push notifications to offline/mobile members
list(channelId, cursor?, limit=50): Message[]
SELECT * FROM messages WHERE channel_id=:id AND is_deleted=false
AND (cursor IS NULL OR created_at < :cursor)
ORDER BY created_at DESC LIMIT :limit
Also load attachments in same query (LEFT JOIN)
react(messageId, userId, emoji): reactions JSONB
Toggle logic: if userId in reactions[emoji] → remove. else → add.
UPDATE messages SET reactions = jsonb_set(...)
Emit 'comm.message.reaction' → ws-gateway → 'message:reaction' to channel room
search(query, orgId, userId, channelId?): Message[]
Find all channel IDs user is member of (for this org)
WHERE to_tsvector(content) @@ plainto_tsquery(:query)
AND channel_id IN (:userChannelIds)
AND is_deleted = false ORDER BY created_at DESC LIMIT 50
sendSystem(channelId, text): void — system message, user_id = SYSTEM_USER_UUID

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 24RWPTMS Auto-Channel SystemConfidential
## CURSOR TASK
## 04
## Voice Service — Livekit Integration
Build apps/comm-svc/src/services/voice.service.ts — full Livekit integration.
Install: pnpm add @livekit/livekit-server-sdk
createRoom(channelId, name, createdBy, orgId): VoiceRoom
livekitRoomName = `rwptms-${orgId}-${uuid()}`
INSERT voice_rooms record
Emit 'comm.voice.room_created' → ws-gateway → 'voice:room_created' to channel:{channelId}
joinRoom(roomId, userId, userName, role): {livekitToken, livekitWsUrl}
Check room exists + is_active=true
Generate AccessToken (code exactly as in Section 6.3 of this spec)
canPublishData = role === 'manager' (allows muting others)
INSERT voice_participants (ON CONFLICT UPDATE joined_at=now(), left_at=null)
Emit 'comm.voice.user_joined' → ws-gateway → 'voice:user_joined' to channel
leaveRoom(roomId, userId): void
UPDATE voice_participants SET left_at=now() WHERE room_id=:rid AND user_id=:uid AND
left_at IS NULL
Emit 'comm.voice.user_left' → ws-gateway → 'voice:user_left' to channel
Count remaining active participants. If 0: schedule auto-end after 30s (BullMQ delayed job).
endRoom(roomId, requesterId, role): void
Assert role=manager OR createdBy=requesterId
Call Livekit API: roomServiceClient.deleteRoom(livekitRoomName)
UPDATE all participants: left_at=now(). UPDATE room: is_active=false, ended_at=now().
Emit 'comm.voice.room_ended' → ws-gateway → 'voice:room_ended' to channel
handleLivekitWebhook(event): void — POST /livekit/webhook
event.event === 'participant_left': update voice_participants.left_at
event.event === 'room_finished': set voice_rooms.is_active=false
Validate webhook: WebhookReceiver.receive(body, authHeader) from Livekit SDK

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 25RWPTMS Auto-Channel SystemConfidential
## CURSOR TASK
## 05
ws-gateway: Wire All Channel + Voice Events
Extend apps/ws-gateway/src/events.controller.ts with ALL comm events.
ON SOCKET CONNECTION (in socket.on('connect') handler):
- socket.join(`user:${userId}`) — for DMs and @mentions
- socket.join(`org:${orgId}`) — for org-wide events
- Get user's channels: NATS send 'comm.channel.list' → get all channel IDs
- for each channel: socket.join(`channel:${channelId}`)
ADD @EventPattern handlers for these NATS events:
'comm.message.sent' → this.server.to(`channel:${event.channelId}`).emit('message:new', event)
'comm.message.edited' → emit 'message:edited' to channel room
'comm.message.deleted' → emit 'message:deleted' to channel room
'comm.message.reaction' → emit 'message:reaction' to channel room
'comm.mention.new' → emit 'mention:new' to user:{userId} room
'comm.dm.new' → emit 'dm:new' to user:{recipientId} room
'comm.channel.created' → emit 'channel:created' to org:{orgId} room
'comm.channel.updated' → emit 'channel:updated' to channel:{channelId} room
'comm.channel.archived' → emit 'channel:archived' to org:{orgId} room
'comm.member.added' → emit 'member:added' to channel:{channelId}
ALSO: socket.join(`channel:${channelId}`) for the new member if online
'comm.member.removed' → emit 'member:removed' to channel:{channelId}
ALSO: socket.leave(`channel:${channelId}`) for removed member if online
'comm.voice.room_created'→ emit 'voice:room_created' to channel:{channelId}
'comm.voice.user_joined' → emit 'voice:user_joined' to channel:{channelId}
'comm.voice.user_left' → emit 'voice:user_left' to channel:{channelId}
'comm.voice.room_ended' → emit 'voice:room_ended' to channel:{channelId}
## HANDLE CLIENT SOCKET EVENTS:
socket.on('typing:start', data => this.server.to(`channel:${data.channelId}`).emit('user:typing',
{userId, isTyping:true}))
socket.on('typing:stop', data => emit user:typing {isTyping:false})
socket.on('message:read', data => NATS emit 'comm.channel.mark_read' {channelId, userId})
socket.on('channel:join', data => socket.join(`channel:${data.channelId}`))
socket.on('channel:leave',data => socket.leave(`channel:${data.channelId}`))

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 26RWPTMS Auto-Channel SystemConfidential
## CURSOR TASK
## 06
React Web Portal — Channel Sidebar + Chat UI
Build the communication panel in the React web portal.
Path: src/components/layout/CommunicationPanel.tsx
This is a persistent left sidebar (280px) visible on all pages.
CHANNEL SIDEBAR (left, 280px, dark indigo background):
Organization name at top
Search channels input
## Sections (collapsible):
## TEXT CHANNELS
# general ← always first
! announcements ← second (! icon not #)
# team-backend
# team-frontend
+ Add channel button (managers only)
VOICE CHANNELS (separate section)
Shows active voice rooms with participant count
Join button on hover
## DIRECT MESSAGES
User avatars with online dots (green/gray)
+ New DM button
Unread count: red badge pill on channels with unread messages
Active channel: highlighted indigo background
Muted channels: shown with volume-off icon
MAIN CHAT AREA (flex 1):
Channel header: # name | description | member count | voice room button | search icon
MESSAGES LIST (virtualized with react-virtual):
Group messages by day: 'Today', 'Yesterday', 'March 17'
Avatar + name + timestamp on first message from user
Subsequent messages from same user in 2 min: compact (no avatar/name repeat)
System messages: centered gray italic text, no avatar
Images: inline thumbnail (click to expand), files: download link chip
Reactions: emoji row below message, click to toggle, show count
Hover actions: react (emoji) | reply | edit | pin | delete icons

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 27RWPTMS Auto-Channel SystemConfidential
@mention: amber highlight on message if you are mentioned
TYPING INDICATOR: above input, shows names
VOICE ROOM BANNER: full-width inside chat if active room:
Indigo background, speaker avatars, participant count, 'Join' button
MESSAGE INPUT (bottom):
TipTap editor (rich text) + file attach icon + emoji picker + send button
@mention: type @ → dropdown of channel members (filter as typed)
Shift+Enter for new line, Enter to send
STATE (Zustand commStore):
activeChannelId, channels[], messages{channelId: []}, typingUsers{}, voiceRooms{}
unreadCounts{channelId: number}
React Query: ['channels', orgId] and ['messages', channelId, cursor]
Socket.io: handle all events from Section 10.1 and update Zustand store

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 28RWPTMS Auto-Channel SystemConfidential
## CURSOR TASK
## 07
## Flutter Mobile — Chat Tab + Voice Screen
Build the Chat tab for the Flutter mobile app (both employee and manager).
This is Tab 4 (employee) / Tab 5 (manager).
CHANNEL LIST SCREEN (ChatScreen):
ListView of ChannelListTile widgets
ChannelListTile: channel icon (#/!/@) + name + last message preview + time + unread badge
Sections: TEXT CHANNELS | DIRECT MESSAGES
Pull to refresh → re-fetch GET /channels
Tap channel → navigate to ChannelScreen
FAB: new DM (employee) or + new custom channel (manager)
CHANNEL SCREEN (ChannelScreen):
App bar: # channel-name | member count | voice room button | search icon
VOICE ROOM BANNER (top, if active): 'Voice active — 3 participants' + 'Join' button
MESSAGE LIST (reversed ListView, newest at bottom):
Load last 50 on open. On scroll to top: load next 50 (cursor pagination).
MessageBubble widget: own (right) vs others (left)
System messages: centered italic gray
Images: tap to preview full screen
Long press message → bottom sheet: React | Reply | Edit (own) | Delete (own/mgr) | Pin (mgr)
TYPING INDICATOR: shows animated dots + '{name} is typing...'
MESSAGE INPUT BAR (sticky bottom):
TextField + attach icon + emoji icon + send button
On @ type: show UserPickerOverlay (filtered org members)
On send: POST /channels/:id/messages + update local list optimistically
VOICE ROOM SCREEN (VoiceRoomScreen — full screen takeover):
Connect using livekit_client Flutter SDK with token from POST /voice/:roomId/join
Participant tiles: avatar + name + speaking ring + mute icon
Controls bar: mute self | camera | screen share | hang up (red)
Hang up → POST /voice/:roomId/leave → pop screen
WEBSOCKET (Socket.io Flutter client):
On channel open: emit 'channel:join'
On channel close: emit 'channel:leave'

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 29RWPTMS Auto-Channel SystemConfidential
Listen: 'message:new' → append to message list + scroll if at bottom
Listen: 'message:reaction' → update reaction on message
Listen: 'user:typing' → show/hide typing indicator
Listen: 'voice:room_created' → show voice banner
Listen: 'voice:user_joined' → update participant count on banner
Listen: 'member:added' → if it's current user: add channel to list
Emit: 'typing:start' on text input (debounced 300ms)
Emit: 'typing:stop' on 3s of no typing
Emit: 'message:read' when user scrolls to bottom of channel

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 30RWPTMS Auto-Channel SystemConfidential
## CURSOR TASK
## 08
Livekit Self-Host Docker + Config + Firewall
Add Livekit to docker-compose.yml and configure for production.
STEP 1 — Generate secrets:
openssl rand -hex 32 → LIVEKIT_API_SECRET (paste into .env)
The API key can be any string, e.g. 'rwptms-livekit-key'
STEP 2 — Create livekit.yaml in project root:
port: 7880
rtc:
port_range_start: 50000
port_range_end: 60000
use_external_ip: true # CRITICAL for production — uses server public IP
tcp_port: 7881 # TURN over TCP fallback
keys:
rwptms-livekit-key: {LIVEKIT_API_SECRET}
webhook:
api_key: rwptms-livekit-key
urls:
- http://comm-svc:3012/livekit/webhook
logging:
level: warn
STEP 3 — Add to docker-compose.yml:
livekit:
image: livekit/livekit-server:latest
restart: unless-stopped
ports:
## - '7880:7880'
## - '7881:7881/tcp'
## - '50000-60000:50000-60000/udp'
volumes:
## - ./livekit.yaml:/livekit.yaml
command: --config /livekit.yaml
networks: [rwptms_network]

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 31RWPTMS Auto-Channel SystemConfidential
STEP 4 — Add to .env:
LIVEKIT_API_KEY=rwptms-livekit-key
LIVEKIT_API_SECRET={generated above}
LIVEKIT_WS_URL=wss://your-domain.com:7881
LIVEKIT_HTTP_URL=http://livekit:7880
STEP 5 — Server firewall rules (CRITICAL — voice will NOT work without these):
TCP 7880: open (Livekit HTTP API — internal only, can keep private)
TCP 7881: OPEN TO INTERNET (TURN TLS — fallback for restricted networks)
UDP 50000-60000: OPEN TO INTERNET (WebRTC media — THIS IS THE MAIN ONE)
Without these UDP ports open, voice will fail for users behind firewalls/NAT.
STEP 6 — Test Livekit is working:
curl http://localhost:7880/ → should return Livekit version info
Use Livekit Meet test page to verify audio/video works: https://meet.livekit.io
Enter your wss:// URL + token generated by comm-svc

RWPTMS — Auto-Channel System: Organization Communicationv1.0  |  NestJS + Socket.io + Livekit
Page 32RWPTMS Auto-Channel SystemConfidential
Everything in One Place — Summary
What gets auto-created and when
- Organization created → #general + #announcements → all members added
- Team created → #team-{name} → all team members + managers added
- Employee joins team → added to #team-{name} → welcome message sent
- Employee leaves team → removed from #team-{name} → history kept
- Team renamed → channel renamed → everyone's sidebar updates instantly
- Team deleted → channel archived → history preserved, members removed
- New employee joins org → added to #general → welcome message sent
- Employee deactivated → removed from ALL channels → messages kept
Build order — 8 tasks, ~8 days total
Task 01 Auto-channel NATS listeners (1 day) — the core auto-join logic
Task 02 Channel + member service (1 day) — CRUD + unread counts + DM creation
Task 03 Message service (1.5 days) — send, react, search, system messages
Task 04 Voice service + Livekit tokens (1 day)— room create, join, leave, webhook
Task 05 ws-gateway channel events (0.5 day) — bridge NATS to Socket.io
Task 06 React web portal chat UI (2 days) — sidebar + messages + voice banner
Task 07 Flutter mobile chat tab (2 days) — channel list + chat + voice screen
Task 08 Livekit Docker + firewall (0.5 day) — self-host setup + port config
Zero additional cost — everything free
- Livekit (Apache 2.0): $0 — self-hosted voice/video, unlimited participants
- Socket.io: $0 — already in ws-gateway, real-time text events
- PostgreSQL: $0 — already running, add rwptms_comm database
- Redis: $0 — already running for NATS pub/sub
- MinIO: $0 — already running for screenshot storage, reuse for file attachments
- NATS: $0 — already running for all microservice communication
- Server cost for Livekit: 512MB RAM extra on your existing server
RWPTMS Auto-Channel System v1.0 — Confidential — Engineering Document