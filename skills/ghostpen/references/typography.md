# 比例与尺寸

先统一基准，允许局部微调。无刊物要求时可从下列设置试画一版，再按成图修改。

```json
{"op":"style.set","bondMm":4.3,"labelPt":7,"captionPt":6,"linePt":0.5,"spacingPct":20}
```

这是原稿的比例。原稿宽度缩半，纸上有效字号和线宽也缩半。用 check --visual --width-mm 查看最终大小和实际渲染字体。提高 DPI 只增加像素。先给反应中心腾出空间，确有需要再调整字号，避免相同元素无缘无故忽大忽小。条件、化合物编号和原子标签要分得清，电荷与上下标缩小后仍要读得清。

局部时 style.set 指定 atoms、bonds、arrows、captions 或 step。bond.length 指定 bond、fixed 和 lengthMm，只移动未固定的一侧。检查相邻分支和箭头。不要强行拉开环或用粗键强调反应中心，以免误读立体化学。旧 CLI 若没有样式操作，保留现有字号，通过调整坐标和间距改善布局。
