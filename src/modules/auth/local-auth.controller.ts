import {
  Body,
  Controller,
  Get,
  Post,
  Headers,
  HttpCode,
  Header,
} from '@nestjs/common';
import {
  ApiTags,
  ApiProperty,
  ApiOkResponse,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { IsEmail, IsString, MinLength, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { LocalAuthService } from './local-auth.service.js';
import { ErrorDto } from '../registry/dto/registry.dto.js';
class LoginDto {
  @ApiProperty({ example: 'demo@exajun.local' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;
  @ApiProperty({
    example: '<your-password>',
    minLength: 1,
    maxLength: 128,
    writeOnly: true,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}
class SessionUserDto {
  @ApiProperty() id: string;
  @ApiProperty() email: string;
  @ApiProperty() name: string;
}
class LoginResponseDto {
  @ApiProperty({
    description:
      'Opaque bearer credential. Web server keeps it in an HttpOnly cookie.',
    example: '<session-token>',
  })
  token: string;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
  @ApiProperty({ type: SessionUserDto }) user: SessionUserDto;
}
@ApiTags('Authentication')
@ApiResponse({ status: 400, type: ErrorDto })
@ApiResponse({ status: 401, type: ErrorDto })
@ApiResponse({ status: 503, type: ErrorDto })
@Controller('api/v1/auth')
export class LocalAuthController {
  constructor(private readonly auth: LocalAuthService) {}
  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: LoginResponseDto })
  @ApiResponse({ status: 429, type: ErrorDto })
  login(@Body() body: LoginDto) {
    return this.auth.login(body.email, body.password);
  }
  @Get('session')
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth('session')
  @ApiOkResponse({ type: SessionUserDto })
  session(@Headers('authorization') authorization?: string) {
    return this.auth.authenticate(authorization);
  }
  @Post('logout')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth('session')
  @ApiResponse({ status: 204, description: 'Session revoked.' })
  logout(@Headers('authorization') authorization?: string) {
    return this.auth.logout(authorization);
  }
}
