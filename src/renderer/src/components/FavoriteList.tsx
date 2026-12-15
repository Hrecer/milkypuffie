import { useMemo } from 'react'
import { SidebarList } from '@/components/SidebarList'
import type { FavoriteFolder } from '../../../shared/types'

interface SidebarProps {
  favorites: FavoriteFolder[]
  activeFid: number | null
  onSelect: (fid: number) => void
}

/**
 * 本地收藏夹列表。
 *
 * 选中态用「黑色重要按钮」那一档：墨黑药丸 + 白字 + 奶油金计数。
 * 未选中是「普通按钮」那一档：透明底 + 墨色字，hover 时描边显形、文字转奶油金。
 * 药丸高 34px，与按钮同高。
 */
export function FavoriteList({ favorites, activeFid, onSelect }: SidebarProps) {
  const total = useMemo(() => favorites.reduce((sum, favorite) => sum + favorite.videos.length, 0), [favorites])
  const activeKey = favorites.find((favorite) => favorite.fid === activeFid) ? String(activeFid) : null

  return (
    <SidebarList
      ariaLabel="本地收藏夹"
      label={
        <>
          收藏夹 · {favorites.length}
          {total !== favorites.length && <span className="ml-1 normal-case tracking-normal">/ {total} 个视频</span>}
        </>
      }
      items={favorites.map((favorite) => ({
        key: String(favorite.fid),
        name: favorite.name,
        count: favorite.videos.length,
        onSelect: () => onSelect(favorite.fid)
      }))}
      activeKey={activeKey}
    />
  )
}
