// SPDX-License-Identifier: LGPL-2.1-or-later
// A single decoder per dedicated Web Worker. The host only exposes read_at
// for one local Blob. No filesystem, device access, network or secondary input.
#include <stdint.h>
#include <math.h>
#include <errno.h>
#include <stdio.h>
#include <time.h>
#include "libavformat/avformat.h"
#include "libavcodec/avcodec.h"
#include "libavutil/display.h"
#include "libavutil/imgutils.h"
#include "libswscale/swscale.h"

#define OUT(n) __attribute__((export_name(n)))
__attribute__((import_module("local"),import_name("read_at")))
extern int read_at(uint8_t *dst, double offset, int size);
static int64_t length, pos;
static AVFormatContext *in;
static AVCodecContext *decoder;
static AVStream *stream;
static AVFrame *frame;
static AVPacket *packet;
static SwsContext *sws;
static int drain, width, height, turn, stride, source_w, source_h;
static uint8_t *rgba;
static double duration, first, current, frame_span;
static int have_first;
static int read_bytes(void *p,uint8_t *out,int n) {
    if (pos >= length) return AVERROR_EOF;
    n=FFMIN(n,length-pos);
    int got=read_at(out,(double)pos,n);
    if(got!=n) return AVERROR(EIO);
    pos+=got;
    return got;
}
static int64_t seek_bytes(void *p,int64_t delta,int origin) {
    origin &= ~AVSEEK_FORCE;
    if(origin==AVSEEK_SIZE) return length;
    int64_t base=origin==SEEK_SET?0:origin==SEEK_CUR?pos:origin==SEEK_END?length:-1;
    if(base < 0 || delta < -base || delta > length-base) return AVERROR(EINVAL);
    return pos=base+delta;
}
static int deny(AVFormatContext *ctx, AVIOContext **io, const char *url, int flags, AVDictionary **options) {
    return AVERROR(EPERM);
}
OUT("open") int begin(double size,int edge) {
    if(size<1 || size>9007199254740991.0 || edge<64 || edge>1440 || in) return -1;
    length=(int64_t)size;
    av_log_set_level(AV_LOG_QUIET);
    in=avformat_alloc_context();
    if(!in) return -1;
    int n=128*1024;
    uint8_t *buf=av_malloc(n);
    if(!buf) return -1;
    in->pb=avio_alloc_context(buf,n,0,NULL,read_bytes,NULL,seek_bytes);
    if(!in->pb) return -1;
    in->flags |= AVFMT_FLAG_CUSTOM_IO;
    in->io_open=deny;
    in->probesize=4*1024*1024;
    in->max_analyze_duration=4*AV_TIME_BASE;
    in->max_streams=64;
    if(avformat_open_input(&in,NULL,NULL,NULL)<0 || avformat_find_stream_info(in,NULL)<0) return -2;
    const AVCodec *codec=NULL;
    int k=av_find_best_stream(in,AVMEDIA_TYPE_VIDEO,-1,-1,&codec,0);
    if(k<0 || !codec) return -3;
    stream=in->streams[k];
    AVCodecParameters *params=stream->codecpar;
    if(stream->disposition & AV_DISPOSITION_ATTACHED_PIC) return -3;
    decoder=avcodec_alloc_context3(codec);
    if(!decoder || avcodec_parameters_to_context(decoder,params)<0) return -3;
    decoder->thread_count=1;
    decoder->max_pixels=4096*2304;
    decoder->pkt_timebase=stream->time_base;
    if(avcodec_open2(decoder,codec,NULL)<0) return -3;
    int w=source_w=decoder->width,h=source_h=decoder->height;
    if(w<=0 || h<=0 || w>8192 || h>8192 || w*h>decoder->max_pixels) return -4;
    AVRational ratio=av_guess_sample_aspect_ratio(in,stream,NULL);
    double sar=av_q2d(ratio);
    double display=w*(sar>0.125 && sar<8?sar:1);
    double scale=FFMIN(1.0,edge/FFMAX(display,h));
    width=FFMAX(2,(int)round(display*scale));
    height=FFMAX(2,(int)round(h*scale));
    stride=width*4;
    const AVPacketSideData *data=av_packet_side_data_get(params->coded_side_data,params->nb_coded_side_data,AV_PKT_DATA_DISPLAYMATRIX);
    if(data && data->size>=9*sizeof(int32_t)){
        double angle=-av_display_rotation_get((const int32_t*)data->data);
        if(isfinite(angle)) turn=((int)round(angle/90.0)+4)%4;
    }
    packet=av_packet_alloc();
    frame=av_frame_alloc();
    rgba=av_malloc(stride*height+64);
    if(!packet || !frame || !rgba) return -5;
    if(stream->duration>0) duration=stream->duration*av_q2d(stream->time_base);
    else if(in->duration>0) duration=(double)in->duration/AV_TIME_BASE;
    return 0;
}
OUT("width") int output_w(void){return width;}
OUT("height") int output_h(void){return height;}
OUT("turn") int rotation(void){return turn;}
OUT("duration") double span(void){return duration;}
OUT("origin") double origin(void){return first;}
OUT("pts") double pts(void){return current;}
OUT("frame_span") double sample_duration(void){return frame_span;}
OUT("rgba") uint8_t *data(void){return rgba;}
OUT("seek") int move_to(double sec) {
    if(!have_first || !isfinite(sec) || sec<0 || sec>864000) return -1;
    int64_t target=(int64_t)floor((first+sec)/av_q2d(stream->time_base));
    if(av_seek_frame(in,stream->index,target,AVSEEK_FLAG_BACKWARD)<0) return -1;
    avcodec_flush_buffers(decoder);
    av_packet_unref(packet);
    drain=0;
    return 0;
}
OUT("read") int read_next(double requested) {
    for(;;) {
        int ret=avcodec_receive_frame(decoder,frame);
        if(ret==AVERROR_EOF) return 0;
        if(ret==AVERROR(EAGAIN)){
            if(drain) return -6;
            do {
                av_packet_unref(packet);
                ret=av_read_frame(in,packet);
            } while(ret>=0 && packet->stream_index!=stream->index);
            if(ret==AVERROR_EOF) drain=1;
            else if(ret<0) return -7;
            ret=avcodec_send_packet(decoder,drain?NULL:packet);
            av_packet_unref(packet);
            if(ret<0) return -8;
            continue;
        }
        if(ret<0 || (frame->flags&AV_FRAME_FLAG_CORRUPT)) return -9;
        if(frame->best_effort_timestamp==AV_NOPTS_VALUE) return -10;
        double timestamp=frame->best_effort_timestamp*av_q2d(stream->time_base);
        if(!isfinite(timestamp)) return -10;
        if(!have_first){first=timestamp;have_first=1;}
        current=timestamp-first;
        frame_span=frame->duration>0?frame->duration*av_q2d(stream->time_base):0;
        if(current+frame_span<=requested+0.000001 && current<requested) continue;
        if(frame->width!=source_w || frame->height!=source_h) return -11;
        sws=sws_getCachedContext(sws,frame->width,frame->height,frame->format,width,height,AV_PIX_FMT_RGBA,SWS_BILINEAR,NULL,NULL,NULL);
        if(!sws) return -12;
        uint8_t *planes[4]={rgba,NULL,NULL,NULL};
        int strides[4]={stride,0,0,0};
        if(sws_scale(sws,(const uint8_t *const*)frame->data,frame->linesize,0,frame->height,planes,strides)!=height) return -13;
        return 1;
    }
}

// wasi-libc has a monotonic clock but no process CPU clock. Keep the linked
// library on the same time unit as <time.h> without depending on host files.
clock_t clock(void) {
    struct timespec t;
    if(clock_gettime(CLOCK_MONOTONIC,&t)) return (clock_t)-1;
    return (clock_t)(t.tv_sec*(uint64_t)CLOCKS_PER_SEC + (uint64_t)t.tv_nsec*CLOCKS_PER_SEC/1000000000);
}
