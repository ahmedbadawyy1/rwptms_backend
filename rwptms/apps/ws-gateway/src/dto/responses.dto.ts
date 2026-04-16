import { ApiProperty } from '@nestjs/swagger';

export class WsGatewayHealthResponseDto {
  @ApiProperty({ example: 'WS Gateway is running' })
  message!: string;
}

export class WsJoinRoomResponseDto {
  @ApiProperty({ example: true })
  joined!: boolean;
}

