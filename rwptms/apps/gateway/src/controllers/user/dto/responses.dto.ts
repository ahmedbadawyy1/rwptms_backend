import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiErrorEnvelopeDto,
  ApiPaginationMetaDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class OrganizationDto {
  @ApiProperty({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  id!: string;

  @ApiProperty({ example: 'Acme Inc' })
  name!: string;

  @ApiProperty({ example: 'acme-inc' })
  slug!: string;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/logo.png' })
  logoUrl?: string | null;

  @ApiProperty({ example: 'starter' })
  plan!: string;

  @ApiProperty({ example: 10 })
  maxUsers!: number;

  @ApiProperty({ example: 'UTC' })
  timezone!: string;

  @ApiProperty({ example: '09:00' })
  workStartTime!: string;

  @ApiProperty({ example: '17:00' })
  workEndTime!: string;

  @ApiProperty({
    example: '1,2,3,4,5',
    description: 'CSV of ISO weekday numbers (1=Mon .. 7=Sun).',
  })
  workDays!: string;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiProperty({
    example: false,
    description: 'When true, check-in is blocked unless the desktop agent is running.',
  })
  requireAgentForCheckin!: boolean;

  @ApiProperty({
    example: false,
    description: 'When true, stopping the desktop agent auto-checks out an open work session.',
  })
  autoCheckoutOnAgentStop!: boolean;

  @ApiProperty({ example: '2026-04-16T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-16T10:00:00.000Z' })
  updatedAt!: string;
}

export class UserDto {
  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  id!: string;

  @ApiProperty({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  organizationId!: string;

  @ApiProperty({ example: 'jane.doe@acme.com' })
  email!: string;

  @ApiProperty({ example: 'Jane' })
  firstName!: string;

  @ApiProperty({ example: 'Doe' })
  lastName!: string;

  @ApiPropertyOptional({ example: 'avatars/org_123/user_456.webp' })
  avatarUrl?: string | null;

  @ApiProperty({ example: 'employee' })
  role!: string;

  @ApiProperty({ example: 'active' })
  status!: string;

  @ApiPropertyOptional({ example: 'Engineering' })
  department?: string | null;

  @ApiPropertyOptional({ example: 'Frontend Engineer' })
  jobTitle?: string | null;

  @ApiPropertyOptional({ example: '+201234567890' })
  phone?: string | null;

  @ApiProperty({ example: 'UTC' })
  timezone!: string;

  @ApiProperty({ example: '2026-04-16T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-16T10:00:00.000Z' })
  updatedAt!: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Present on /auth/me and /users/me responses (enriched by gateway).',
  })
  mfaEnabled?: boolean;
}

export class MeDataDto {
  @ApiProperty({ type: UserDto })
  user!: UserDto;

  @ApiProperty({ type: OrganizationDto })
  organization!: OrganizationDto;
}

export class MeResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: MeDataDto })
  data!: MeDataDto;
}

export class SimpleSuccessDataDto {
  @ApiProperty({ example: true })
  success!: true;
}

export class SimpleSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: SimpleSuccessDataDto })
  data!: SimpleSuccessDataDto;
}

export class InviteUserResultDataDto {
  @ApiProperty({
    type: UserDto,
    description: 'Invited user record (status=invited).',
  })
  user!: UserDto;

  @ApiProperty({
    example:
      'inv_eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature',
  })
  invitationToken!: string;
}

export class InviteUserResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: InviteUserResultDataDto })
  data!: InviteUserResultDataDto;
}

export class InviteBulkResultItemDto {
  @ApiProperty({ example: 'new.user@acme.com' })
  email!: string;

  @ApiPropertyOptional({ type: UserDto })
  user?: UserDto;

  @ApiPropertyOptional({
    example:
      'inv_eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature',
  })
  invitationToken?: string;

  @ApiPropertyOptional({ example: 'Email already in organization' })
  error?: string;
}

export class InviteBulkResultDto {
  @ApiProperty({ type: [InviteBulkResultItemDto] })
  results!: InviteBulkResultItemDto[];
}

export class InviteBulkResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: InviteBulkResultDto })
  data!: InviteBulkResultDto;
}

export class PaginatedUsersDataDto {
  @ApiProperty({ type: [UserDto] })
  data!: UserDto[];
}

export class UsersListResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [UserDto] })
  data!: UserDto[];
}

export class UserPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [UserDto] })
  data!: UserDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}

export class UserResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: UserDto })
  data!: UserDto;
}

export class UserCollectionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [UserDto] })
  data!: UserDto[];
}

export class OrganizationResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: OrganizationDto })
  data!: OrganizationDto;
}

export class OrgStatsDataDto {
  @ApiProperty({ example: 42 })
  userCount!: number;

  @ApiProperty({ example: 7 })
  teamCount!: number;
}

export class OrgStatsResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: OrgStatsDataDto })
  data!: OrgStatsDataDto;
}

export class UserActionDataDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiPropertyOptional({ example: 'Operation completed successfully' })
  message?: string;
}

export class UserActionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: UserActionDataDto })
  data!: UserActionDataDto;
}

export class UserActivitySummaryDataDto {
  @ApiProperty({ type: [Object], example: [] })
  summary!: Array<Record<string, unknown>>;

  @ApiProperty({ example: 120 })
  totalMinutes!: number;
}

export class UserActivitySummaryResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: UserActivitySummaryDataDto })
  data!: UserActivitySummaryDataDto;
}

export class TeamDto {
  @ApiProperty({ example: '1b2b3c4d-1111-2222-3333-444455556666' })
  id!: string;

  @ApiProperty({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  organizationId!: string;

  @ApiProperty({ example: 'Backend Team' })
  name!: string;

  @ApiPropertyOptional({ example: 'Owns backend services.' })
  description?: string | null;

  @ApiPropertyOptional({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  managerId?: string | null;

  @ApiPropertyOptional({ example: '#0ea5e9' })
  color?: string | null;

  @ApiProperty({ example: '2026-04-16T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-16T10:00:00.000Z' })
  updatedAt!: string;
}

export class TeamMemberDto {
  @ApiProperty({ example: 'a1111111-b222-c333-d444-e55555555555' })
  id!: string;

  @ApiProperty({ example: '1b2b3c4d-1111-2222-3333-444455556666' })
  teamId!: string;

  @ApiProperty({ example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  userId!: string;

  @ApiProperty({ example: '2026-04-16T10:00:00.000Z' })
  joinedAt!: string;
}

export class TeamMemberResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: TeamMemberDto })
  data!: TeamMemberDto;
}

export class TeamsListResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [TeamDto] })
  data!: TeamDto[];
}

export class TeamPaginatedResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [TeamDto] })
  data!: TeamDto[];

  @ApiProperty({ type: ApiPaginationMetaDto })
  declare meta: ApiPaginationMetaDto;
}

export class TeamResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: TeamDto })
  data!: TeamDto;
}

export class ApiErrorResponseDto extends ApiErrorEnvelopeDto {}

