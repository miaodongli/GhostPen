# 交付前审图

从 inspect 取已保存原稿的 revision 填入 REV。以下例子用 83 mm，按实际版面调整。每次生成新路径。

```bash
ghostpen inspect draft.ghostpen
ghostpen preview draft.ghostpen --labels atoms --out ids.png --base "$REV"
ghostpen preview draft.ghostpen --labels none --width-mm 83 --out proof.png --base "$REV"
ghostpen check draft.ghostpen --visual --strict --width-mm 83 --dpi 600 --base "$REV"
```

1. 读 errors、warnings、unchecked 和 visual。化学核验有范围，不能凭结果保证反应真实。视觉检查通过也不能替代人工或 Agent 看图。特别检查未核验的自由端、立体标记、隐式氢、电子去向和氢转移。
2. 打开 proof.png。按最终尺寸看阅读顺序、行间留白、分子大小和条件归属。放大检查裁切、被遮住的电荷、孤对、改错的目标和过小文字。交叉可能合理，说明保留原因。
   - 逐步核对 `fromOn` 的 `pairId`、原子上的 `pairs` 和 `visiblePairs`。每一对显示的电子都有用途，另保留用户手绘的标记。检查负号贴近哪个原子，缩小看仍要能分清负号、键和电子点。
   - 对每条从孤对出发的箭头，确认两颗点都清楚，箭尾与点之间看得到白。若出现 `ARROW_PAIR_CONTACT`，按返回的对象 ID 调整弧度或分子间距，重新审图直至消除接触。不能靠切到 `minimal` 让警告消失。
3. 有确定错误时用 ID 找到对象，只改必要部分。对所有修改重新检查。无法测量、检查中断或缺少严格检查能力时不标成品通过。没有量到图注时不可保证含图注总高。
4. 严格检查和看图都完成后再交付。严格导出时重复验证同一版本和参数。最后查看实际输出。用不同画幅时分别检查。

```bash
ghostpen export draft.ghostpen --visual --strict --width-mm 83 --dpi 600 --base "$REV" --out final.png
ghostpen export draft.ghostpen --visual --strict --width-mm 83 --base "$REV" --out final.svg
```

交换文件另做 export 和 import 到新文件，核对结构、键级、端点、文字和外观。缺少真实 ChemDraw 验证时明确说明。交付前保留 .ghostpen 原稿。

## 从对照试画中发现的问题

- 羰基上的短弧很容易压住双键。从键中段靠外的一侧起笔，箭尖指向氧的可见边缘。看图时沿箭身走一遍，特别检查箭尾有没有和双键混在一起。局部移动箭尖后用 inspect 再核对 fromOn 和 toOn。画面上相邻的碳与单键是不同的电子目标。
- 从一行换成两行时，给加号和试剂留位置。无归属的加号不能假定随 step 自动移动。两步在同一行重复画同一个中间体时，加上步骤标识或改用折行，避免读者把两个副本理解为共同反应物。
- 交付时在记录中写明画幅、所用字体、实测字号和线宽、原稿版本号、保留的警告和未核验事项。当前内嵌 GhostPen Sans 的拉丁字形基于 DejaVu Sans。声明的字体族不保证每一个字符都能显示。中文条件或特殊符号需要在目标环境下查看实际预览。
