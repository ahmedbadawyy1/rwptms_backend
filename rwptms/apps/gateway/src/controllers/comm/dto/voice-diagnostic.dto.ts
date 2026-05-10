import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/**
 * Telemetry payload submitted by the LiveKit-connected client. Sample once the peer connection
 * reaches `connected` (and optionally every ~30s thereafter for long sessions). The selected
 * candidate-pair tells us which media path is in use; rooms that fall back to TURN/relay or run
 * with high RTT/loss are flagged in the comm-svc logs and emitted as `comm.voice.diagnostic_recorded`.
 */
export class SubmitVoiceDiagnosticDto {
  @ApiPropertyOptional({
    enum: ['host', 'srflx', 'prflx', 'relay'],
    description:
      'Selected ICE candidate-pair type from RTCPeerConnection.getStats() (`type=candidate-pair, nominated=true, state=succeeded`). `relay` means the call is going through TURN.',
  })
  @IsOptional()
  @IsString()
  @IsIn(['host', 'srflx', 'prflx', 'relay'])
  selectedPairType?: string;

  @ApiPropertyOptional({ enum: ['host', 'srflx', 'prflx', 'relay'] })
  @IsOptional()
  @IsString()
  @IsIn(['host', 'srflx', 'prflx', 'relay'])
  localCandidateType?: string;

  @ApiPropertyOptional({ enum: ['host', 'srflx', 'prflx', 'relay'] })
  @IsOptional()
  @IsString()
  @IsIn(['host', 'srflx', 'prflx', 'relay'])
  remoteCandidateType?: string;

  @ApiPropertyOptional({ enum: ['udp', 'tcp', 'tls'] })
  @IsOptional()
  @IsString()
  @IsIn(['udp', 'tcp', 'tls'])
  protocol?: string;

  @ApiPropertyOptional({ description: 'Round-trip time in milliseconds.', example: 42 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(60_000)
  rttMs?: number;

  @ApiPropertyOptional({ description: 'Audio jitter in milliseconds.', example: 5 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10_000)
  jitterMs?: number;

  @ApiPropertyOptional({ description: 'Outbound packet loss percentage (0–100).', example: 0.4 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  packetLossPct?: number;

  @ApiPropertyOptional({ description: 'Outbound bitrate in kilobits per second.', example: 64 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(50_000)
  bitrateKbps?: number;

  @ApiPropertyOptional({
    description: 'Browser-reported network type (`wifi`, `cellular`, `ethernet`, …).',
    example: 'wifi',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  networkType?: string;

  @ApiPropertyOptional({ description: 'Last ICE connection state seen by the client.', example: 'connected' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  iceConnectionState?: string;

  @ApiPropertyOptional({ description: 'Free-form notes from the client (≤256 chars).' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  notes?: string;
}
