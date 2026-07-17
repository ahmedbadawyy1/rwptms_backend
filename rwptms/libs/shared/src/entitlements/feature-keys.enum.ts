export enum FeatureKey {
  // Project management
  CORE_PM = 'core.pm',
  CORE_CHAT = 'core.chat',
  CORE_MOBILE = 'core.mobile',
  PM_SCRUM = 'pm.scrum',
  PM_EPICS = 'pm.epics',
  // HR
  HR_ATTENDANCE = 'hr.attendance',
  HR_LEAVE = 'hr.leave',
  HR_SHIFTS = 'hr.shifts',
  HR_DISPUTES = 'hr.disputes',
  // Monitoring
  MONITOR_AGENT = 'monitor.agent',
  MONITOR_SCREENSHOTS = 'monitor.screenshots',
  // Reports
  REPORTS_PRODUCTIVITY = 'reports.productivity',
  REPORTS_EXPORTS = 'reports.exports',
  // Collaboration
  COLLAB_VOICE = 'collab.voice',
  COLLAB_MEETINGS = 'collab.meetings',
  COLLAB_MEETINGS_CHAT = 'collab.meetings.chat',
  /** Approach A — host browser records locally to their device (low cost). */
  COLLAB_MEETINGS_RECORDING_LOCAL = 'collab.meetings.recording.local',
  /** Approach B — LiveKit Egress cloud recording + server download (Enterprise). */
  COLLAB_MEETINGS_RECORDING = 'collab.meetings.recording',
  COLLAB_MEETINGS_ATTACHMENTS = 'collab.meetings.attachments',
  COLLAB_MEETINGS_WHITEBOARD = 'collab.meetings.whiteboard',
  COLLAB_MEETINGS_LIVEDOC = 'collab.meetings.livedoc',
  COLLAB_MEETINGS_REACTIONS = 'collab.meetings.reactions',
  WORKSPACE_NOTION = 'workspace.notion',
  // Security
  SECURITY_MFA = 'security.mfa',
  SECURITY_SSO = 'security.sso',
  SECURITY_AUDIT = 'security.audit',
  // Integrations
  INTEGRATIONS_WEBHOOKS = 'integrations.webhooks',
  INTEGRATIONS_API = 'integrations.api',
}
