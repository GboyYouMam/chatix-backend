import { Module } from '@nestjs/common';
import { FightClubGateway } from './fight-club.gateway';
import { FightClubService } from './fight-club.service';
import { FightClubRepository } from './fight-club.repository';
import { FightReactionLogController } from './fight-reaction-log.controller';
import { FightReactionLogRepository } from './fight-reaction-log.repository';
import { FightReactionLogService } from './fight-reaction-log.service';
import { AuthModule } from '../auth/auth.module';
import { AchievementsModule } from '../achievements/achievements.module';

@Module({
  imports: [AuthModule, AchievementsModule],
  controllers: [FightReactionLogController],
  providers: [
    FightClubGateway,
    FightClubService,
    FightClubRepository,
    FightReactionLogRepository,
    FightReactionLogService,
  ],
})
export class FightClubModule {}
