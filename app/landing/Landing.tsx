'use client';

import './page.css';
import { LoginButton } from '../src/components/LoginButton';
import scrollToElement from '@/lib/html_document';
import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { getTutorials } from '@/lib/config';
import { Swiper, SwiperSlide } from 'swiper/react';
import { Navigation, Pagination, Scrollbar, A11y } from "swiper/modules";
import "swiper/css";
import "swiper/css/navigation";
import "swiper/css/pagination";
import "swiper/css/scrollbar";
import { guides } from '@/lib/videoGuides';

import { PlanCards, useGoogleStart, type Offer } from "./Purchase";

export function SetupHistory({ plans, children }: { plans: Offer[]; children: ReactNode }) {
    const params = useSearchParams();

    useEffect(() => {
        const { history, location } = window;
        if (history.state?.dailyBriefSetup || !location.search) return;
        const url = location.href;
        history.replaceState(history.state, "", "/landing");
        history.pushState({ ...history.state, dailyBriefSetup: true }, "", url);
    }, []);

    return params.size ? children : <Landing plans={plans} />;
}

export default function Landing({ plans }: { plans: Offer[] }) {
    const { startGoogle, loginGoogle, progress } = useGoogleStart();
    const tutorials = getTutorials();
    const topics = Object.keys(guides);

    return (
        <>
        {progress}
        <div className="landing">
            <div className="header">
                <strong>Dyta Brief</strong>
                <div>
                    <div className="a" onClick={() => {scrollToElement('features')}}>Features</div>
                    <div className="a" onClick={() => {scrollToElement('plans')}}>Plans</div>
                    <div className="a" onClick={() => {scrollToElement('links')}}>Links</div>
                </div>
                <div>
                    <LoginButton onClick={loginGoogle} />
                    <div className="button-d-bl" onClick={() => scrollToElement('plans')}>Get Started</div>
                </div>
            </div>
            <div className="block block_1">
                <div>
                    <h1>Your Team.</h1>
                    <h1>Your Day.</h1>
                    <h1>One Brief.</h1>
                    <p>Dyta Brief helps teams organize daily operations, manage employees, track tasks, and keep everyone aligned in one simple platform.</p>
                    <div className="flex">
                        <div className="button-d-bl" onClick={() => scrollToElement('plans')}>Get Started</div>
                        <LoginButton onClick={loginGoogle} />
                    </div>
                    <div>
                        <span>Quick Setup</span>
                        <span>Built for every team</span>
                        <span>Custom functionality</span>
                    </div>
                </div>
            </div>
            <div id='features' className='no-padding-margin'></div>
            <div className="block block_2" >
                <h3>ONE CONNECTED WORKSPACE</h3>
                <h4>Everything your team needs for the day</h4>
                <h5>Replace scattered tools and manual follow-ups with one clear view of the work that matters.</h5>
                <div className="four-block">
                        <div img-id="document">
                            <h1>Daily Reports</h1>
                            <div>Create, review and manage daily reports with clear, structured updates.</div>
                        </div>
                        <div img-id="done">
                            <h1>Action Tracker</h1>
                            <div>Track tasks from open to resolved, with ownership and due dates.</div>
                        </div>
                        <div img-id="document-yellow">
                            <h1>Departments</h1>
                            <div>Organize employees, teams and responsibilities across your company.</div>
                        </div>
                        <div img-id="tasks-red">
                            <h1>Team Communication</h1>
                            <div>Keep important communication connected to daily operations.</div>
                        </div>
                </div>
            </div>
            <div className="no-padding-margin" id="plans"></div>
            <div className="block block_3">
                <h4>Choose a plan for your team</h4>
                <h5>Every plan includes the same tools. Pick the number of people who need access.</h5>
                <PlanCards plans={plans} startGoogle={startGoogle} />
                <div className='small-block-blue'>
                    <h3>Move work forward, together</h3>
                    <h4>Make every workday easier.</h4>
                    <h5>Bring your daily operations, reports and team management into one place.</h5>
                    <div className="button-w-bl" onClick={() => scrollToElement('plans')}>Get Started</div>
                </div>
            </div>
            <div className='videos'>
                <h3>ONE CONNECTED WORKSPACE</h3>
                <h4>Everything your team needs for the day</h4>
                <h5>Replace scattered tools and manual follow-ups with one clear view of the work that matters.</h5>

                <Swiper
                    spaceBetween={50}
                    slidesPerView={1}
                    onSlideChange={(swiper) => swiper.el.querySelectorAll('video').forEach(v => v.pause())}
                    modules={[Navigation, Pagination, Scrollbar, A11y]}
                    navigation
                    scrollbar={{ draggable: true }}
                >
                    {topics.map((topic) => (
                        <SwiperSlide key={topic} style={{ height: '50vw' }}>
                            <video
                                className="swiper-no-swiping"
                                src={`/api/guides/${topic}`}
                                controls
                                playsInline
                                preload="metadata"
                                aria-label={`Video guide: ${topic}`}
                                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                            />
                        </SwiperSlide>
                    ))}
                </Swiper>
            </div>
            <div className="footer" id='links'>
                <div>
                    <strong>Dyta Brief</strong>
                    <div>
                        <div>Daily operations, made simple for modern teams</div>
                        <div className='a' onClick={() => {scrollToElement('features')}}>Features</div>
                        <div className='a' onClick={() => {scrollToElement('plans')}}>Plans</div>
                        <Link href={'/privacy-page'}>Privacy Policy</Link>
                        <Link href={'/terms-of-use'}>Terms of Use</Link>
                    </div>
                </div>
                <div>
                    <div>© 2026 Dyta Brief. All rights reserved.</div>
                    <div>Built to make every day count.</div>
                </div>
            </div>
        </div>
        </>
    )
}
