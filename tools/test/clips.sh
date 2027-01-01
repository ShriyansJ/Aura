#!/bin/bash
# Makes the short clips the video wallpaper test uses, in tools/out/video. Needs ffmpeg.
mkdir -p "$(dirname "$0")/../out/video" && cd "$(dirname "$0")/../out/video" || exit 1
[ -f tiny.mp4 ] && exit 0
V="ffmpeg -v error -y -f lavfi -i testsrc2=s=1280x720:r=30:d=4"
$V -f lavfi -i sine=d=4 -c:v libx264 -pix_fmt yuv420p -c:a aac "loop é.mp4" &
ffmpeg -v error -y -f lavfi -i testsrc2=s=1280x720:r=60:d=2 -c:v libvpx-vp9 -b:v 1M -cpu-used 8 -deadline realtime a.webm &
ffmpeg -v error -y -f lavfi -i "color=c=red:s=640x720:d=2[a];color=c=blue:s=640x720:d=2[b];[a][b]hstack" -c:v libx264 -pix_fmt yuv420p halves.mkv &
ffmpeg -v error -y -f lavfi -i sine=d=2 -c:a aac sound.mp4 &
head -c 20000 /dev/urandom > broken.mp4; wait
ffmpeg -v error -y -f lavfi -i testsrc2=s=160x90:r=30:d=1 -c:v libx264 -pix_fmt yuv420p tiny.mp4
