import {
  Controller,
  Get,
  Header,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { FightReactionLogService } from './fight-reaction-log.service';

@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin/fight-logs')
export class FightReactionLogController {
  constructor(private readonly logs: FightReactionLogService) {}

  @Get('matches')
  listMatches() {
    return this.logs.listMatches();
  }

  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="fight-reactions.csv"')
  @Header('Cache-Control', 'no-store')
  exportCsv(
    @Query('matchId', new ParseUUIDPipe({ optional: true })) matchId?: string,
  ) {
    return this.logs.exportCsv(matchId);
  }
}
