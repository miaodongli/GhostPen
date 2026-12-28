# 布局

先画一行中的中心步骤，量出最长条件和最远弯箭头占的空间。主结构和反应箭头对齐，试剂跟随对应步骤。保持反应中心容易追踪，避免无意义的旋转。条件长时延长对应直箭头或换行，别把所有箭头一律加长。按包括隐式氢、电子点、曲线、箭头和条件在内的可见边界调间距。

- 单栏容得下就保持紧凑。超宽时先调间距、朝向或折行。分支复杂可选双栏。折返处加清晰的过渡箭头，必要时在下一行复画相同中间体，别重复计算步骤。
- layout.transform 用 molecules 选代表原子、step 选整步。角度逆时针，坐标以键长为单位、向上为正。保留条件的所属关系。旧版可用 selection.move 平移完整组分。手调过的图不要盲目 scheme.clean。
- 参考 [Organic Letters Scheme 4](https://pmc.ncbi.nlm.nih.gov/articles/PMC12501944/#sch4) 的折返和按条件分配箭长、[Chemical Science Scheme 10](https://pmc.ncbi.nlm.nih.gov/articles/PMC5949604/figure/sch10/) 的分叉和长弧。构图只作参考。
