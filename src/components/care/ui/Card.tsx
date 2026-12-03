import { Card as AstryxCard } from "@astryxdesign/core/Card";
import { cn } from "@/lib/care/utils";

interface CardProps {
  children: React.ReactNode;
  className?: string;
  title?: string;
  action?: React.ReactNode;
}

export function Card({ children, className, title, action }: CardProps) {
  // 카드의 표면 스타일은 Astryx에 맡기고 화면별 여백과 제목 배치를 유지한다.
  return (
    <AstryxCard className={cn("min-w-0 p-3 sm:p-5", className)} elevation="low">
      {(title || action) && (
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          {title && (
            <h3 className="min-w-0 text-base font-semibold text-slate-900 sm:flex-1">{title}</h3>
          )}
          {action && <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">{action}</div>}
        </div>
      )}
      {children}
    </AstryxCard>
  );
}
